const fs = require('fs');
const path = 'artifacts/iconic-app/components/Screen.tsx';
let content = fs.readFileSync(path, 'utf8');

if (!content.includes('forwardRef')) {
  content = content.replace(
    /import \{[\s\S]*?\} from "react";/,
    `import { ReactNode, forwardRef } from "react";`
  );
  content = content.replace(
    /export function Screen\(\{([\s\S]*?)\}: Props\) \{/,
    `export const Screen = forwardRef<ScrollView, Props>(function Screen({$1}, ref) {`
  );
  content = content.replace(
    /<ScrollView/,
    `<ScrollView ref={ref as any}`
  );
  content += `\n`;
  fs.writeFileSync(path, content);
  console.log('Screen ref fixed');
}
