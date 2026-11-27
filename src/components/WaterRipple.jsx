import { useEffect, useState, useRef } from "react";

export default function WaterRipple() {
    const [ripples, setRipples] = useState([]);
    const lastRippleTime = useRef(0);
    const lastMousePos = useRef({ x: 0, y: 0 });

    useEffect(() => {
        const createRipple = (x, y, scale = 1, isHover = false) => {
            const newRipple = {
                x,
                y,
                scale,
                isHover,
                id: Date.now() + Math.random(),
            };
            
            setRipples((prev) => [...prev, newRipple]);

            // Remove the ripple after the animation completes (1.4 seconds)
            setTimeout(() => {
                setRipples((prev) => prev.filter((r) => r.id !== newRipple.id));
            }, 1400);
        };

        const handleClick = (e) => {
            createRipple(e.clientX, e.clientY, 1, false);
            lastRippleTime.current = Date.now();
        };

        window.addEventListener("click", handleClick);
        
        return () => {
            window.removeEventListener("click", handleClick);
        };
    }, []);

    return (
        <div className="fixed inset-0 pointer-events-none z-[9999] overflow-hidden">
            {ripples.map((ripple) => (
                <div
                    key={ripple.id}
                    className="animate-water-ripple"
                    style={{
                        left: ripple.x - 20, // center the 40px circle
                        top: ripple.y - 20,
                        width: 40,
                        height: 40,
                        transform: `scale(${ripple.scale})`,
                        opacity: ripple.isHover ? 0.6 : 1,
                    }}
                />
            ))}
        </div>
    );
}
