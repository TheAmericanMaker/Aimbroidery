/**
 * featureFlags.ts — build-time switches for optional product surfaces.
 *
 * HOSTED_SERVICES_ENABLED gates every user-visible surface of the optional
 * Huginn-operated hosted services: the cloud account panel, the hosted AI
 * provider and its usage/budget UI, cloud customer-portal sync, and the
 * hosted QuickBooks OAuth broker. The community edition ships with it off —
 * no hosted backend is operated today, so those surfaces would only ever read
 * "not configured". The client code is retained (and stays fail-closed) so a
 * companion deployment can re-enable it by building with
 * `VITE_ENABLE_HOSTED_SERVICES=true`.
 *
 * Local and self-managed features never consult this flag.
 */
export const HOSTED_SERVICES_ENABLED: boolean =
  import.meta.env.VITE_ENABLE_HOSTED_SERVICES === "true";
