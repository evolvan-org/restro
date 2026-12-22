/**
 * Query keys for the packages domain. One enum per API domain (Yoho convention):
 * every `useQuery` in `requests/packages.ts` keys off a member here.
 */
export enum PackagesQueryKey {
  Packages = 'packages',
}
