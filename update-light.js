const fs = require('fs');

// 1. Update colors.ts
const colorsPath = 'artifacts/iconic-app/constants/colors.ts';
let colorsContent = fs.readFileSync(colorsPath, 'utf8');

colorsContent = colorsContent.replace(/light: \{[\s\S]*?\},/m, `light: {
    // Legacy aliases
    text: "#1C1C1E",
    tint: "#0BE607",

    // Core surfaces
    background: "#F2F2F7",
    foreground: "#1C1C1E",

    // Cards / elevated surfaces
    card: "#FFFFFF",
    cardForeground: "#1C1C1E",
    elevated: "#FFFFFF",

    // Primary action color (logo green, refined for premium feel)
    primary: "#0BE607",
    primaryForeground: "#0A0C08",

    // Brand button gradient (logo green), used for primary buttons app-wide
    primaryGradient: ["#29E33B", "#10B720"],

    // Secondary surfaces
    secondary: "#E5E5EA",
    secondaryForeground: "#1C1C1E",

    // Muted / subdued
    muted: "#E5E5EA",
    mutedForeground: "#5F5F66",

    // Accent
    accent: "#E5E5EA",
    accentForeground: "#1C1C1E",

    // Destructive
    destructive: "#FF3B30",
    destructiveForeground: "#FFFFFF",

    // Borders / inputs
    border: "#E5E5EA",
    input: "#E5E5EA",

    // Domain accents (rings, charts, badges)
    water: "#32ADE6",
    calorie: "#FF9500",
    protein: "#AF52DE",
    steps: "#34C759",
    success: "#34C759",
    warning: "#FFCC00",
  },`);

fs.writeFileSync(colorsPath, colorsContent);

// 2. Update useTheme.tsx
const themePath = 'artifacts/iconic-app/hooks/useTheme.tsx';
let themeContent = fs.readFileSync(themePath, 'utf8');
themeContent = themeContent.replace(/useState<ThemeMode>\("dark"\)/, `useState<ThemeMode>("light")`);
// update comment
themeContent = themeContent.replace(/Default is dark — the brand experience/, `Default is light — clean premium look`);
fs.writeFileSync(themePath, themeContent);
console.log('colors & theme updated');
