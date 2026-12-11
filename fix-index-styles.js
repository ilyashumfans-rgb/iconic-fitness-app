const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/index.tsx';
let content = fs.readFileSync(path, 'utf8');

// NearMe CTA is green, text/icons are white. No change needed.

// PackageCategoryTile
content = content.replace(
  /backgroundColor: "#0A0C08"/g,
  `backgroundColor: colors.card`
);
content = content.replace(
  /<AppText weight="700" size=\{16\} color="#FFFFFF">/g,
  `<AppText weight="700" size={16} color={colors.cardForeground}>`
);
content = content.replace(
  /<AppText size=\{12\} color="#FFFFFF" style=\{\{ opacity: 0.8, marginTop: 2 \}\}>/g,
  `<AppText size={12} color={colors.mutedForeground} style={{ marginTop: 2 }}>`
);
content = content.replace(
  /<Feather name="grid" size=\{24\} color="#0A0C08" \/>/g,
  `<Feather name="grid" size={24} color={colors.cardForeground} />`
);

// We need to fix the gradients for package categories if they are meant to be light.
// The user asked for "white rounded cards". The image in the tile can keep its dark gradient.

// Book button in class card
content = content.replace(
  /color=\{booked \|\| full \? colors.mutedForeground : "#FFFFFF"\}/g,
  `color={booked || full ? colors.mutedForeground : colors.primaryForeground}`
);

// Welcome Celebration modal
content = content.replace(
  /<AppText weight="700" size=\{24\} color="#FFFFFF">/g,
  `<AppText weight="700" size={24} color={colors.foreground}>`
);
content = content.replace(
  /color="rgba\(255,255,255,0.85\)"/g,
  `color={colors.mutedForeground}`
);

fs.writeFileSync(path, content);
console.log('Index styles fixed');
