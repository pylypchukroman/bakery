export {
  createProduct,
  deactivateProduct,
  deleteProduct,
  getProduct,
  listProducts,
  reactivateProduct,
  renameProduct,
  type Product,
} from "./products";
export {
  confirmNewCustomer,
  createCustomer,
  deactivateCustomer,
  getCustomer,
  listCustomers,
  reactivateCustomer,
  renameCustomer,
  setCustomerDeliveryWeekdays,
  WEEKDAYS,
  type Customer,
  type Weekday,
} from "./customers";
export {
  listCustomerAliases,
  listProductAliases,
  matchCustomerName,
  matchProductName,
  removeCustomerAlias,
  removeProductAlias,
  type CustomerAlias,
  type ProductAlias,
} from "./aliases";
