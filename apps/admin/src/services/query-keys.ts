/** Query keys for the admin API. Sign-out clears the whole cache, so none carries the admin's id. */
export enum AdminQueryKey {
  Restaurants = 'admin-restaurants',
  Restaurant = 'admin-restaurant',
  Packages = 'admin-packages',
  Refunds = 'admin-refunds',
}
