export default {
    content: ["./index.html", "./src/**/*.{js,jsx}"],
    theme: {
        extend: {
            colors: {
                navy: {
                    950: "#0a0e1a",
                    900: "#0f1422",
                    800: "#151c30",
                    700: "#1e2a45",
                },
                cyan: {
                    400: "#00d4ff",
                    500: "#00b8d9",
                },
                teal: {
                    400: "#00c9a7",
                },
            },
            fontFamily: {
                sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
            },
            animation: {
                "fade-in-up": "fadeInUp 0.5s ease-out forwards",
                "fade-in": "fadeIn 0.4s ease-out forwards",
                "slide-in-left": "slideInLeft 0.4s ease-out forwards",
                "float": "float 3s ease-in-out infinite",
                "pulse-dot": "pulse-dot 1.5s ease-in-out infinite",
            },
        },
    },
    plugins: [],
};