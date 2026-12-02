// Lets `tsc -p apps/web` pass in a clean checkout, before `next build` writes next-env.d.ts.
declare module "*.css";
