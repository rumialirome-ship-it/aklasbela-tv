import { useState, useEffect, useCallback } from 'react';

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export const useCountdown = (drawTime: string) => {
    const [display, setDisplay] = useState<{status: 'LOADING' | 'SOON' | 'OPEN' | 'CLOSED', text: string}>({ status: 'LOADING', text: '...' });

    const getCycle = useCallback(() => {
        if (!drawTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(drawTime.trim())) {
            return { openTime: new Date(0), closeTime: new Date(0) };
        }

        const nowMs = Date.now();
        const nowPKT = new Date(nowMs + PKT_OFFSET_MS);
        const [drawH, drawM] = drawTime.trim().split(':').map(Number);

        // 1. Determine cycle start (Current 4:00 PM PKT context using UTC methods on PKT-shifted timestamp)
        const openPKT = new Date(nowPKT.getTime());
        openPKT.setUTCHours(16, 0, 0, 0);
        if (nowPKT.getUTCHours() < 16) {
            openPKT.setUTCDate(openPKT.getUTCDate() - 1);
        }

        // 2. Determine draw close relative to that start
        const closePKT = new Date(openPKT.getTime());
        closePKT.setUTCHours(drawH, drawM, 0, 0);
        if (drawH < 16) {
            closePKT.setUTCDate(closePKT.getUTCDate() + 1);
        }

        const openTime = new Date(openPKT.getTime() - PKT_OFFSET_MS);
        const closeTime = new Date(closePKT.getTime() - PKT_OFFSET_MS);

        return { openTime, closeTime };
    }, [drawTime]);

    useEffect(() => {
        const formatTime12h = (date: Date) => {
            let hours = date.getHours();
            const minutes = date.getMinutes();
            const ampm = hours >= 12 ? 'PM' : 'AM';
            hours = hours % 12;
            hours = hours || 12;
            return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
        };

        const update = () => {
            const nowMs = Date.now();
            const { openTime, closeTime } = getCycle();
            const openMs = openTime.getTime();
            const closeMs = closeTime.getTime();

            let next: { status: 'LOADING' | 'SOON' | 'OPEN' | 'CLOSED'; text: string };
            if (closeMs === 0) {
                next = { status: 'CLOSED', text: 'MARKET CLOSED' };
            } else if (nowMs < openMs) {
                next = { status: 'SOON', text: `Starts @ ${formatTime12h(openTime)}` };
            } else if (nowMs >= openMs && nowMs < closeMs) {
                const distance = closeMs - nowMs;
                const hours = Math.floor(distance / (1000 * 60 * 60));
                const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
                const seconds = Math.floor((distance % (1000 * 60)) / 1000);
                next = {
                    status: 'OPEN',
                    text: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
                };
            } else {
                next = { status: 'CLOSED', text: 'MARKET CLOSED' };
            }

            setDisplay(prev => (prev.status === next.status && prev.text === next.text ? prev : next));
        };

        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, [getCycle]);

    return display;
};
