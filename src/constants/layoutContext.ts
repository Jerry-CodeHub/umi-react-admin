import { createContext } from 'react';

/**
 * 是否渲染在主布局（ProLayout）内部：src/loading.tsx 用它决定要不要画顶栏骨架。
 * 由 app.tsx 的 layout childrenRender 提供；布局外（登录页、冷启动时布局分包还在加载）为 false
 */
export const InLayoutContext = createContext(false);
