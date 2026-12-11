const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/more.tsx';
let content = fs.readFileSync(path, 'utf8');

const shadowCode = `
const SOFT_SHADOW = Platform.select({
  web: { boxShadow: "0 4px 20px rgba(0,0,0,0.06)" } as any,
  default: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 2,
  },
});
`;

if (!content.includes('SOFT_SHADOW')) {
  // Inject before styles
  content = content.replace(
    /const styles = StyleSheet\.create\(\{/,
    shadowCode + '\nconst styles = StyleSheet.create({'
  );

  // Add to profileCard
  content = content.replace(
    /profileCard: \{([\s\S]*?)\},/,
    `profileCard: {$1, ...SOFT_SHADOW},`
  );

  // Add to listGroup
  content = content.replace(
    /listGroup: \{([\s\S]*?)\},/,
    `listGroup: {$1, ...SOFT_SHADOW},`
  );

  // Add to toolIconWrap
  content = content.replace(
    /toolIconWrap: \{([\s\S]*?)\},/,
    `toolIconWrap: {$1, ...SOFT_SHADOW},`
  );
  
  // Make borders hairlineWidth instead of 1 so it's super soft
  content = content.replace(
    /borderWidth: 1,/g,
    `borderWidth: StyleSheet.hairlineWidth,`
  );
  
  fs.writeFileSync(path, content);
  console.log('Shadows added to MoreScreen');
}
