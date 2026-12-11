/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "true" to build the optional hosted-services surfaces. Off by default. */
  readonly VITE_ENABLE_HOSTED_SERVICES?: string;
}

declare module "jspdf";
declare module "jspdf-autotable";
declare module "xlsx";
