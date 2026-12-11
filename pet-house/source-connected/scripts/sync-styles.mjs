import {readFileSync,writeFileSync} from 'node:fs';
const root=new URL('../',import.meta.url);
const sources=['room.css','room-hud.css','profile-upgrade.css','themes.css','companion-ui.css','companion-fx.css','estate-ui.css','companion-tutorial.css','moving-ceremony.css','creative-ui.css','social.css','visitor.css','design-ui.css','room-access.css','room-navigation.css','room-landscape.css','life-ui.css','studio.css','adventure.css','responsive-layout.css'];
writeFileSync(new URL('styles.css',root),'/* 自动合并；修改源样式后执行 node scripts/sync-styles.mjs。 */\n'+sources.map(name=>`/* ${name} */\n${readFileSync(new URL(name,root),'utf8')}`).join('\n'));
const legacy=['room-hud.css','shop-panel.css'];
writeFileSync(new URL('shop.css',root),'/* 样式整合文件，供原有嵌入入口使用。 */\n'+legacy.map(name=>readFileSync(new URL(name,root),'utf8')).join('\n'));
