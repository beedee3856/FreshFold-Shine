export const PERMISSIONS = [
  "dashboard.view", "tasks.view", "branches.all",
  "orders.view", "orders.manage", "laundry.process", "carwash.view", "carwash.manage", "carwash.process",
  "delivery.manage", "delivery.drive", "customers.view", "customers.manage", "employees.manage",
  "services.manage", "inventory.manage", "finance.view", "finance.manage", "payments.record",
  "refunds.process", "reports.view", "promotions.manage", "corporate.manage", "branches.manage",
  "support.manage", "content.manage", "settings.manage", "audit.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = [...PERMISSIONS].filter((p) => p !== "delivery.drive");
export const ROLES: Record<string, { name: string; perms: Permission[] }> = {
  SUPER_ADMIN: { name: "Super Administrator", perms: all },
  BUSINESS_ADMIN: { name: "Business Administrator", perms: all },
  BRANCH_MANAGER: { name: "Branch Manager", perms: ["dashboard.view", "tasks.view", "orders.view", "orders.manage", "laundry.process", "carwash.view", "carwash.manage", "carwash.process", "delivery.manage", "customers.view", "customers.manage", "inventory.manage", "finance.view", "payments.record", "reports.view", "support.manage"] },
  LAUNDRY_SUPERVISOR: { name: "Laundry Supervisor", perms: ["tasks.view", "orders.view", "orders.manage", "laundry.process", "inventory.manage"] },
  LAUNDRY_ATTENDANT: { name: "Laundry Attendant", perms: ["tasks.view", "laundry.process"] },
  CARWASH_SUPERVISOR: { name: "Car Wash Supervisor", perms: ["tasks.view", "carwash.view", "carwash.manage", "carwash.process", "inventory.manage"] },
  CARWASH_ATTENDANT: { name: "Car Wash Attendant", perms: ["tasks.view", "carwash.process"] },
  CASHIER: { name: "Cashier", perms: ["tasks.view", "orders.view", "carwash.view", "payments.record"] },
  CUSTOMER_SUPPORT: { name: "Customer Support", perms: ["tasks.view", "orders.view", "carwash.view", "customers.view", "support.manage"] },
  DRIVER: { name: "Delivery Driver", perms: ["delivery.drive"] },
  CUSTOMER: { name: "Customer", perms: [] },
};

export const STATUS_LABELS: Record<string, string> = {
  ORDER_PLACED: "Order Placed", ORDER_CONFIRMED: "Order Confirmed", PICKUP_SCHEDULED: "Pickup Scheduled",
  DRIVER_ASSIGNED: "Driver Assigned", DRIVER_EN_ROUTE: "Driver En Route to You", LAUNDRY_COLLECTED: "Laundry Collected",
  RECEIVED: "Received at Laundry Facility", WEIGHING: "Weighing and Inspection", PROCESSING: "Processing",
  WASHING: "Washing", DRYING: "Drying", IRONING: "Ironing", FOLDING: "Folding and Packaging",
  QUALITY_CHECK: "Quality Inspection", READY: "Ready for Dispatch", DELIVERY_ASSIGNED: "Delivery Assigned",
  OUT_FOR_DELIVERY: "Out for Delivery", DELIVERED: "Delivered", COMPLETED: "Completed",
  CANCELLED: "Cancelled", ON_HOLD: "On Hold", PAYMENT_PENDING: "Payment Pending",
  PAYMENT_FAILED: "Payment Failed", AWAITING_CONFIRMATION: "Awaiting Customer Confirmation",
  // car wash
  BOOKED: "Booked", CONFIRMED: "Confirmed", CHECKED_IN: "Vehicle Checked In", IN_PROGRESS: "Washing in Progress", NO_SHOW: "No Show",
};
export const PROCESSING_STAGES = ["PROCESSING", "WASHING", "DRYING", "IRONING", "FOLDING", "QUALITY_CHECK"];
/** Stages staff move manually. Driver stages are driven by the driver workflow. */
export const STAFF_STAGES = ["ORDER_CONFIRMED", "PICKUP_SCHEDULED", "LAUNDRY_COLLECTED", "RECEIVED", "WEIGHING", ...PROCESSING_STAGES, "READY", "COMPLETED"];
export const HOLD_STATES = ["ON_HOLD", "PAYMENT_PENDING", "PAYMENT_FAILED", "AWAITING_CONFIRMATION"];
export const BOOKING_FLOW = ["BOOKED", "CONFIRMED", "CHECKED_IN", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED"];
export const EXPENSE_CATEGORIES = ["Rent", "Electricity", "Water", "Internet", "Salaries", "Cleaning supplies", "Fuel", "Vehicle maintenance", "Equipment maintenance", "Marketing", "Supplier payment", "Delivery", "Other"];
export const PAYMENT_METHODS: Record<string, string> = {
  MPESA_STK: "M-Pesa (STK Push)", MPESA_PAYBILL: "M-Pesa Paybill", MPESA_TILL: "M-Pesa Till (Buy Goods)",
  BANK: "Bank transfer", CARD: "Debit / credit card", CASH: "Cash", ON_DELIVERY: "Pay on delivery", CORPORATE_CREDIT: "Corporate account",
};
export const TICKET_CATEGORIES = ["Question", "Complaint", "Missing garment", "Damaged item", "Refund request", "Order change", "Quotation request"];
