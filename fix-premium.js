const fs = require('fs');

const path = 'artifacts/iconic-app/app/(tabs)/index.tsx';
let content = fs.readFileSync(path, 'utf8');

// Replace static PREMIUM
content = content.replace(
  /const PREMIUM = \{[\s\S]*?\};/,
  `function getPremiumColors(colors: any) {
  const isDark = colors.background === "#000000" || colors.background === "#121212";
  return {
    bgTop: isDark ? "#1A1A1C" : colors.card,
    bgBottom: isDark ? "#050505" : colors.secondary,
    gold: colors.primary,
    goldDeep: colors.primaryGradient[1],
    hairline: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
    text: colors.foreground,
    faint: colors.mutedForeground,
  };
}`
);

// We need to inject `const PREMIUM = getPremiumColors(colors);` into the components that use it.
// They are: NoMembershipCard, JoinMembershipBar, MembershipStatusCard

content = content.replace(
  /function NoMembershipCard\(\{[\s\S]*?\) \{/,
  match => match + '\n  const colors = useColors();\n  const PREMIUM = getPremiumColors(colors);'
);

content = content.replace(
  /function JoinMembershipBar\(\{[\s\S]*?\) \{/,
  match => match + '\n  const colors = useColors();\n  const PREMIUM = getPremiumColors(colors);'
);

// MembershipStatusCard already has `const router = useRouter();`
content = content.replace(
  /function MembershipStatusCard\(\{[\s\S]*?\) \{([\s\S]*?)const queryClient = useQueryClient\(\);/m,
  match => {
    return match.replace(
      /const queryClient = useQueryClient\(\);/,
      `const colors = useColors();\n  const PREMIUM = getPremiumColors(colors);\n  const queryClient = useQueryClient();`
    )
  }
);


fs.writeFileSync(path, content);
console.log('premium fixed');
