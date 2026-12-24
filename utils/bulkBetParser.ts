import { SubGameType } from '../types';

export type BulkEntryKind = 'TWO_DIGIT' | 'OPEN' | 'CLOSE' | 'COMBO';

export interface ParsedBulkSegment {
    kind: BulkEntryKind;
    subGameType: SubGameType;
    label: string;
    sourceDigits?: string;
    numbers: string[];
    amountPerNumber: number;
    subtotal: number;
}

export interface ParsedBulkDuplicate {
    number: string;
    subGameType: SubGameType;
    label: string;
    firstLine: number;
    amountPerNumber: number;
}

export interface ParsedBulkLine {
    lineNumber: number;
    raw: string;
    status: 'valid' | 'error' | 'warning';
    segments: ParsedBulkSegment[];
    errors: string[];
    warnings: string[];
    duplicates: ParsedBulkDuplicate[];
    lineTotal: number;
    entryCount: number;
}

export interface BulkBetGroup {
    subGameType: SubGameType;
    numbers: string[];
    amountPerNumber: number;
}

export interface BulkParseResult {
    lines: ParsedBulkLine[];
    groups: BulkBetGroup[];
    allNumbers: string[];
    duplicates: ParsedBulkDuplicate[];
    totalStake: number;
    totalEntries: number;
    validLineCount: number;
    errorLineCount: number;
    warningLineCount: number;
    hasErrors: boolean;
    hasUnpriced: boolean;
    breakdown: {
        twoDigit: { count: number; stake: number };
        open: { count: number; stake: number };
        close: { count: number; stake: number };
        combo: { count: number; stake: number };
    };
}

export interface BulkParseOptions {
    gameName?: string;
    deduplicate?: boolean;
    fallbackSubType?: SubGameType;
}

const COMBO_MIN_DIGITS = 3;
const COMBO_MAX_DIGITS = 7;

const kindToSubGameType = (kind: BulkEntryKind): SubGameType => {
    if (kind === 'OPEN') return SubGameType.OneDigitOpen;
    if (kind === 'CLOSE') return SubGameType.OneDigitClose;
    return SubGameType.TwoDigit;
};

const kindToLabel = (kind: BulkEntryKind): string => {
    switch (kind) {
        case 'OPEN':
            return 'Open (1D)';
        case 'CLOSE':
            return 'Close (1D)';
        case 'COMBO':
            return 'Combo (K)';
        default:
            return '2-Digit';
    }
};

/**
 * Generates all unique ordered 2-digit combinations (i !== j) from unique digits: n * (n - 1).
 * Reversed pairs (e.g. "12" and "21") are distinct bets; same-digit pairs (e.g. "11") are excluded.
 * Example: "1234" -> ["12", "13", "14", "21", "23", "24", "31", "32", "34", "41", "42", "43"]
 */
const generateUniqueComboPairs = (rawDigits: string): {
    uniqueDigits: string[];
    pairs: string[];
    duplicateDigits: string[];
} => {
    const uniqueDigits: string[] = [];
    const duplicateDigits: string[] = [];
    const seen = new Set<string>();
    const dupSeen = new Set<string>();

    for (const ch of rawDigits) {
        if (!/\d/.test(ch)) continue;
        if (!seen.has(ch)) {
            seen.add(ch);
            uniqueDigits.push(ch);
        } else if (!dupSeen.has(ch)) {
            dupSeen.add(ch);
            duplicateDigits.push(ch);
        }
    }

    uniqueDigits.sort((a, b) => a.localeCompare(b));

    const pairs: string[] = [];
    for (let i = 0; i < uniqueDigits.length; i++) {
        for (let j = 0; j < uniqueDigits.length; j++) {
            if (i !== j) {
                pairs.push(uniqueDigits[i] + uniqueDigits[j]);
            }
        }
    }

    return { uniqueDigits, pairs, duplicateDigits };
};

interface AmountHit {
    start: number;
    end: number;
    amount: number;
    rawToken: string;
}

/**
 * Finds currency indicators using either "Rs" or "R" (case-insensitive),
 * allowing any keyboard separator symbols between currency indicator and value.
 */
const findAmountHits = (line: string): AmountHit[] => {
    const hits: AmountHit[] = [];
    const regex = /(?:^|[^a-zA-Z]|\dx|combo)(rs|r)(?=[^a-zA-Z0-9]*\d)[^a-zA-Z0-9]*(\d+(?:\.\d+)?)/gi;
    let m: RegExpExecArray | null;

    while ((m = regex.exec(line)) !== null) {
        const full = m[0];
        const indicator = m[1];
        const numStr = m[2];
        const leadingOffset = full.toLowerCase().indexOf(indicator.toLowerCase());
        const start = m.index + Math.max(0, leadingOffset);
        const end = regex.lastIndex;
        const amount = Math.round((parseFloat(numStr) || 0) * 100) / 100;
        hits.push({
            start,
            end,
            amount,
            rawToken: line.slice(start, end).trim()
        });
    }

    return hits;
};

interface TokenizedSlice {
    twoDigit: string[];
    open: string[];
    close: string[];
    combo: { digits: string; pairs: string[]; duplicateDigits: string[] }[];
    errors: string[];
    warnings: string[];
}

const tokenizeSegmentText = (
    rawSlice: string,
    defaultMode: SubGameType = SubGameType.TwoDigit
): TokenizedSlice => {
    const result: TokenizedSlice = {
        twoDigit: [],
        open: [],
        close: [],
        combo: [],
        errors: [],
        warnings: []
    };

    const cleaned = rawSlice.trim();
    if (!cleaned) return result;

    // Detect whether this segment is a Combo ("K" or "Combo" keyword) entry
    const comboKeywordRegex = /\b(?:combo|k)\b/gi;
    const compactComboPrefix = /^k(?=\d)/i.test(cleaned);
    const hasComboKeyword = comboKeywordRegex.test(cleaned) || compactComboPrefix;

    if (hasComboKeyword) {
        // Strip combo keyword(s) and check if the user mixed non-combo markers (like 1x/x5) inside the same combo slice
        const withoutKeywords = cleaned
            .replace(/\b(?:combo|k)\b/gi, ' ')
            .replace(/^k(?=\d)/i, ' ')
            .trim();

        const strayXMatch = withoutKeywords.match(/\d+[xX]|[xX]\d+/);
        if (strayXMatch) {
            result.errors.push(`Cannot mix Open/Close token "${strayXMatch[0]}" inside a Combo (K) segment. Put it on a separate line or before Rs.`);
            return result;
        }

        const strayAlpha = withoutKeywords.replace(/[0-9\s,.\-/\\|;:_+=*()[\]{}'"`~!@#$%^&?<>]+/g, '');
        if (strayAlpha.length > 0) {
            result.errors.push(`Unexpected text "${strayAlpha}" in Combo (K) entry. Use digits only (e.g. K 123 Rs30).`);
        }

        const rawDigits = withoutKeywords.replace(/\D/g, '');
        const { uniqueDigits, pairs, duplicateDigits } = generateUniqueComboPairs(rawDigits);

        if (uniqueDigits.length < COMBO_MIN_DIGITS) {
            result.errors.push(
                `Combo (K) requires at least ${COMBO_MIN_DIGITS} unique digits (got ${uniqueDigits.length}${uniqueDigits.length ? `: ${uniqueDigits.join('')}` : ''}).`
            );
            return result;
        }

        if (uniqueDigits.length > COMBO_MAX_DIGITS) {
            result.errors.push(
                `Combo (K) supports a maximum of ${COMBO_MAX_DIGITS} unique digits (got ${uniqueDigits.length}: ${uniqueDigits.join('')}).`
            );
            return result;
        }

        if (duplicateDigits.length > 0) {
            result.warnings.push(`Repeated digit(s) ignored in Combo: ${duplicateDigits.join(', ')}. Using unique digits ${uniqueDigits.join('')}.`);
        }

        result.combo.push({
            digits: uniqueDigits.join(''),
            pairs,
            duplicateDigits
        });
        return result;
    }

    // Standardize all keyboard separators into spaces (preserving letters & digits for token validation)
    const rawTokens = cleaned
        .split(/[^a-zA-Z0-9]+/)
        .map(t => t.trim())
        .filter(Boolean);

    for (const token of rawTokens) {
        // Standalone "combo" / "k" already handled above; ignore stray "rs" / "r" without amount? No, flag it clearly.
        if (/^(?:rs|r)$/i.test(token)) {
            result.errors.push(`Currency indicator "${token}" is missing an amount.`);
            continue;
        }

        // Open bet: e.g. "1x" or "9X"
        if (/^\d[xX]$/.test(token)) {
            result.open.push(token[0]);
            continue;
        }

        // Close bet: e.g. "x5" or "X0"
        if (/^[xX]\d$/.test(token)) {
            result.close.push(token[1]);
            continue;
        }

        // Compact chained Open/Close entries like "1x2x" or "x5x6"
        if (/^(?:(?:\d[xX])+|(?:[xX]\d)+)$/.test(token)) {
            const subMatches = token.match(/\d[xX]|[xX]\d/g) || [];
            subMatches.forEach(sm => {
                if (/^\d[xX]$/.test(sm)) result.open.push(sm[0]);
                else result.close.push(sm[1]);
            });
            continue;
        }

        // Malformed Open/Close tokens like "12x", "x12", "xx", "1x2"
        if (/[xX]/.test(token)) {
            result.errors.push(`Invalid Open/Close token "${token}". Use "1x" for Open (0–9) or "x5" for Close (0–9).`);
            continue;
        }

        // Pure digits
        if (/^\d+$/.test(token)) {
            if (defaultMode === SubGameType.OneDigitOpen && token.length === 1) {
                result.open.push(token);
                continue;
            }
            if (defaultMode === SubGameType.OneDigitClose && token.length === 1) {
                result.close.push(token);
                continue;
            }
            if (token.length === 2) {
                result.twoDigit.push(token);
                continue;
            }
            if (token.length > 2 && token.length % 2 === 0) {
                const pairs = token.match(/.{2}/g) || [];
                result.twoDigit.push(...pairs);
                continue;
            }
            result.errors.push(
                token.length === 1
                    ? `Single digit "${token}" is ambiguous — use "${token}x" for Open, "x${token}" for Close, or 2 digits (00–99).`
                    : `Invalid number "${token}" — use 2-digit pairs (00–99), "1x"/"x5" for 1-digit, or "K ${token}" for Combo.`
            );
            continue;
        }

        result.errors.push(`Unrecognized entry "${token}".`);
    }

    return result;
};

const checkMarketCompatibility = (kind: BulkEntryKind, gameName?: string): string | null => {
    const normalizedGame = String(gameName || '').trim().toUpperCase();
    if (normalizedGame === 'AK' && kind === 'CLOSE') {
        return 'AK does not accept Close (xN) bets. Place Close bets on AKC.';
    }
    if (normalizedGame === 'AKC' && kind !== 'CLOSE') {
        return `AKC only accepts Close (e.g. x5 Rs20) bets, not ${kindToLabel(kind)}.`;
    }
    return null;
};

/**
 * Parses multi-line flexible bulk betting input into validated lines,
 * normalized submission groups, duplicate warnings, and exact stake totals.
 */
export const parseAdvancedBulkInput = (
    rawInput: string,
    options: BulkParseOptions = {}
): BulkParseResult => {
    const {
        gameName,
        deduplicate = true,
        fallbackSubType = SubGameType.TwoDigit
    } = options;

    const rawLines = (rawInput || '').split(/\r?\n/);
    const lines: ParsedBulkLine[] = [];
    const seenBookings = new Map<string, number>(); // key -> first lineNumber
    const allDuplicates: ParsedBulkDuplicate[] = [];
    const groupBucket = new Map<string, BulkBetGroup>(); // key = subGameType::amount

    const breakdown = {
        twoDigit: { count: 0, stake: 0 },
        open: { count: 0, stake: 0 },
        close: { count: 0, stake: 0 },
        combo: { count: 0, stake: 0 }
    };

    let hasUnpriced = false;

    for (let idx = 0; idx < rawLines.length; idx++) {
        const raw = rawLines[idx];
        const trimmed = raw.trim();
        if (!trimmed) continue;

        const lineNumber = idx + 1;
        const errors: string[] = [];
        const warnings: string[] = [];
        const lineDuplicates: ParsedBulkDuplicate[] = [];
        const segments: ParsedBulkSegment[] = [];

        const amountHits = findAmountHits(trimmed);

        if (amountHits.length === 0) {
            hasUnpriced = true;
            // Still parse tokens to give intelligent live feedback while typing
            const strippedIncomplete = trimmed.replace(/(?:^|[^a-zA-Z]|(?<=\dx)|(?<=combo))(?:rs|r)[^0-9]*$/i, '').trim();
            const previewTokens = tokenizeSegmentText(strippedIncomplete, fallbackSubType);
            errors.push(...previewTokens.errors);
            warnings.push(...previewTokens.warnings);

            const pushPreviewSeg = (kind: BulkEntryKind, nums: string[], sourceDigits?: string) => {
                if (nums.length === 0) return;
                const compatErr = checkMarketCompatibility(kind, gameName);
                if (compatErr) errors.push(compatErr);
                segments.push({
                    kind,
                    subGameType: kindToSubGameType(kind),
                    label: kindToLabel(kind),
                    sourceDigits,
                    numbers: nums,
                    amountPerNumber: 0,
                    subtotal: 0
                });
            };

            pushPreviewSeg('TWO_DIGIT', previewTokens.twoDigit);
            pushPreviewSeg('OPEN', previewTokens.open);
            pushPreviewSeg('CLOSE', previewTokens.close);
            previewTokens.combo.forEach(c => pushPreviewSeg('COMBO', c.pairs, c.digits));

            errors.push('Missing bet amount — add R or Rs followed by amount (e.g. Rs20 or R50).');

            lines.push({
                lineNumber,
                raw: trimmed,
                status: 'error',
                segments,
                errors,
                warnings,
                duplicates: [],
                lineTotal: 0,
                entryCount: 0
            });
            continue;
        }

        let cursor = 0;

        for (const hit of amountHits) {
            let slice = trimmed.slice(cursor, hit.start).trim();
            cursor = hit.end;

            // If user wrote "K 123 Rs30 Combo" (or followed by ", 45 Rs20"), fold the trailing "Combo" keyword onto this hit
            const trailingRaw = trimmed.slice(cursor);
            const trailingComboMatch = trailingRaw.match(/^\s*combo\b/i);
            if (trailingComboMatch) {
                const restAfterCombo = trailingRaw.slice(trailingComboMatch[0].length).trim();
                const currentAlreadyCombo = /\b(?:combo|k)\b/i.test(slice) || /^k(?=\d)/i.test(slice);
                if (hit === amountHits[amountHits.length - 1] && !restAfterCombo) {
                    if (!currentAlreadyCombo) {
                        slice = `Combo ${slice}`;
                    }
                    cursor = trimmed.length;
                } else if (currentAlreadyCombo && /^[^a-zA-Z0-9]/.test(trailingRaw.slice(trailingComboMatch[0].length))) {
                    cursor += trailingComboMatch[0].length;
                }
            }

            if (hit.amount <= 0) {
                errors.push(`Amount "${hit.rawToken}" must be greater than zero.`);
                continue;
            }

            const tokenized = tokenizeSegmentText(slice, fallbackSubType);
            errors.push(...tokenized.errors);
            warnings.push(...tokenized.warnings);

            const hasAnyValid =
                tokenized.twoDigit.length > 0 ||
                tokenized.open.length > 0 ||
                tokenized.close.length > 0 ||
                tokenized.combo.length > 0;

            if (!hasAnyValid && tokenized.errors.length === 0) {
                errors.push(`No numbers found before "${hit.rawToken}".`);
                continue;
            }

            const addSegment = (kind: BulkEntryKind, rawNumbers: string[], sourceDigits?: string) => {
                if (rawNumbers.length === 0) return;

                const compatErr = checkMarketCompatibility(kind, gameName);
                if (compatErr) {
                    errors.push(compatErr);
                    return;
                }

                const subGameType = kindToSubGameType(kind);
                const label = kindToLabel(kind);
                const acceptedNumbers: string[] = [];

                for (const num of rawNumbers) {
                    const dupKey = `${subGameType}::${num}`;
                    if (deduplicate && seenBookings.has(dupKey)) {
                        const dupInfo: ParsedBulkDuplicate = {
                            number: num,
                            subGameType,
                            label,
                            firstLine: seenBookings.get(dupKey) || lineNumber,
                            amountPerNumber: hit.amount
                        };
                        lineDuplicates.push(dupInfo);
                        allDuplicates.push(dupInfo);
                        continue;
                    }
                    seenBookings.set(dupKey, lineNumber);
                    acceptedNumbers.push(num);
                }

                if (acceptedNumbers.length === 0) {
                    return;
                }

                const subtotal = Math.round(acceptedNumbers.length * hit.amount * 100) / 100;
                segments.push({
                    kind,
                    subGameType,
                    label,
                    sourceDigits,
                    numbers: acceptedNumbers,
                    amountPerNumber: hit.amount,
                    subtotal
                });
            };

            addSegment('TWO_DIGIT', tokenized.twoDigit);
            addSegment('OPEN', tokenized.open);
            addSegment('CLOSE', tokenized.close);
            tokenized.combo.forEach(c => addSegment('COMBO', c.pairs, c.digits));
        }

        // Check if meaningful trailing text remained after the final amount
        const trailing = trimmed.slice(cursor).trim();
        if (trailing) {
            const cleanedTrailing = trailing.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '').trim();
            if (cleanedTrailing && !/^combo$/i.test(cleanedTrailing)) {
                hasUnpriced = true;
                errors.push(`Trailing entry "${cleanedTrailing}" is missing an R/Rs amount.`);
            }
        }

        if (lineDuplicates.length > 0) {
            const dupSummary = lineDuplicates
                .map(d => `${d.label} ${d.number}${d.firstLine !== lineNumber ? ` (L${d.firstLine})` : ''}`)
                .join(', ');
            warnings.push(`Duplicate skipped (${lineDuplicates.length}): ${dupSummary}`);
        }

        const lineTotal = Math.round(segments.reduce((s, seg) => s + seg.subtotal, 0) * 100) / 100;
        const entryCount = segments.reduce((s, seg) => s + seg.numbers.length, 0);

        const status: ParsedBulkLine['status'] =
            errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'valid';

        // Only fold error-free lines into final booking groups & totals
        if (errors.length === 0) {
            for (const seg of segments) {
                const bucketKey = `${seg.subGameType}::${seg.amountPerNumber}`;
                const existing = groupBucket.get(bucketKey);
                if (existing) {
                    existing.numbers.push(...seg.numbers);
                } else {
                    groupBucket.set(bucketKey, {
                        subGameType: seg.subGameType,
                        numbers: [...seg.numbers],
                        amountPerNumber: seg.amountPerNumber
                    });
                }

                if (seg.kind === 'OPEN') {
                    breakdown.open.count += seg.numbers.length;
                    breakdown.open.stake = Math.round((breakdown.open.stake + seg.subtotal) * 100) / 100;
                } else if (seg.kind === 'CLOSE') {
                    breakdown.close.count += seg.numbers.length;
                    breakdown.close.stake = Math.round((breakdown.close.stake + seg.subtotal) * 100) / 100;
                } else if (seg.kind === 'COMBO') {
                    breakdown.combo.count += seg.numbers.length;
                    breakdown.combo.stake = Math.round((breakdown.combo.stake + seg.subtotal) * 100) / 100;
                } else {
                    breakdown.twoDigit.count += seg.numbers.length;
                    breakdown.twoDigit.stake = Math.round((breakdown.twoDigit.stake + seg.subtotal) * 100) / 100;
                }
            }
        }

        lines.push({
            lineNumber,
            raw: trimmed,
            status,
            segments,
            errors,
            warnings,
            duplicates: lineDuplicates,
            lineTotal,
            entryCount
        });
    }

    const groups = Array.from(groupBucket.values());
    const allNumbers = groups.flatMap(g => g.numbers);
    const totalStake = Math.round(groups.reduce((s, g) => s + g.numbers.length * g.amountPerNumber, 0) * 100) / 100;
    const totalEntries = allNumbers.length;
    const errorLineCount = lines.filter(l => l.status === 'error').length;
    const warningLineCount = lines.filter(l => l.status === 'warning').length;
    const validLineCount = lines.filter(l => l.status !== 'error').length;

    return {
        lines,
        groups,
        allNumbers,
        duplicates: allDuplicates,
        totalStake,
        totalEntries,
        validLineCount,
        errorLineCount,
        warningLineCount,
        hasErrors: errorLineCount > 0,
        hasUnpriced,
        breakdown
    };
};
