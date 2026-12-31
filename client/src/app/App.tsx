import { Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import {
  AdminHomeRedirect,
  AdminProfileProvider,
  RequireModule,
} from "../lib/adminAuth";
import { useSiteBranding } from "../lib/useSiteBranding";
import { lazyPage } from "../shared/chunkReload";
import ErrorBoundary from "../shared/ui/ErrorBoundary";
import PageLoader from "../shared/ui/PageLoader";
import RouteProgress from "../shared/ui/RouteProgress";
import MaintenanceGate from "./MaintenanceGate";
import ProtectedRoute from "./ProtectedRoute";
import { SearchIndexing } from "./SearchIndexing";
import AppProviders from "./providers";

const Landing = lazyPage(() => import("../pages/Landing"));
const TableLogin = lazyPage(() => import("../pages/customer/TableLogin"));
const TrackOrder = lazyPage(() => import("../pages/customer/TrackOrder"));
const Menu = lazyPage(() => import("../pages/customer/Menu"));
const CustomerInvoice = lazyPage(() => import("../pages/customer/CustomerInvoice"));

const AdminLogin = lazyPage(() => import("../pages/admin/AdminLogin"));
const StaffLogin = lazyPage(() => import("../pages/admin/StaffLogin"));
const ForgotPassword = lazyPage(() => import("../pages/admin/ForgotPassword"));
const AdminLayout = lazyPage(() => import("../pages/admin/AdminLayout"));
const Dashboard = lazyPage(() => import("../features/dashboard/pages/Dashboard"));
const Categories = lazyPage(() => import("../pages/admin/Categories"));
const Subcategories = lazyPage(() => import("../pages/admin/Subcategories"));
const FoodItems = lazyPage(() => import("../pages/admin/FoodItems"));
const Tables = lazyPage(() => import("../pages/admin/Tables"));
const QrCodes = lazyPage(() => import("../pages/admin/QrCodes"));
const AdminKot = lazyPage(() => import("../features/kitchen/pages/AdminKot"));
const Chefs = lazyPage(() => import("../pages/admin/Chefs"));
const Orders = lazyPage(() => import("../features/orders/pages/Orders"));
const OrderDetail = lazyPage(() => import("../features/orders/pages/OrderDetail"));
const Gst = lazyPage(() => import("../features/gst/pages/Gst"));
const Refunds = lazyPage(() => import("../features/refunds/pages/Refunds"));
const Invoices = lazyPage(() => import("../features/orders/pages/Invoices"));
const Shifts = lazyPage(() => import("../features/shifts/pages/Shifts"));
const DayClose = lazyPage(() => import("../features/shifts/pages/DayClose"));
const Printing = lazyPage(() => import("../features/printing/pages/Printing"));
const Inventory = lazyPage(() => import("../features/inventory/pages/Inventory"));
const Customers = lazyPage(() => import("../features/customers/pages/Customers"));
const Bookings = lazyPage(() => import("../features/bookings/pages/Bookings"));
const PublicBill = lazyPage(() => import("../features/customers/pages/PublicBill"));
const Feedback = lazyPage(() => import("../pages/customer/Feedback"));
const BookTable = lazyPage(() => import("../pages/customer/BookTable"));
const MenuCard = lazyPage(() => import("../pages/MenuCard"));
const NewOrder = lazyPage(() => import("../features/orders/pages/NewOrder"));
const Pos = lazyPage(() => import("../features/pos/pages/Pos"));
const Captain = lazyPage(() => import("../features/captain/pages/Captain"));
const InventoryApp = lazyPage(() => import("../features/inventory/pages/InventoryApp"));
const Kiosk = lazyPage(() => import("../features/kiosk/pages/Kiosk"));
const PickupBoard = lazyPage(() => import("../features/kiosk/pages/PickupBoard"));
const KioskAdmin = lazyPage(() => import("../features/kiosk/pages/KioskAdmin"));
const Displays = lazyPage(() => import("../features/displays/pages/Displays"));
const Staff = lazyPage(() => import("../features/staff/pages/Staff"));
const DisplayScreen = lazyPage(() => import("../features/displays/pages/DisplayScreen"));
const RestaurantSettings = lazyPage(
  () => import("../pages/admin/RestaurantSettings"),
);
const ChangePassword = lazyPage(() => import("../pages/admin/ChangePassword"));
const Team = lazyPage(() => import("../pages/admin/Team"));
const Awards = lazyPage(() => import("../pages/admin/Awards"));
const Banners = lazyPage(() => import("../pages/admin/Banners"));
const Coupons = lazyPage(() => import("../pages/admin/Coupons"));
const Reviews = lazyPage(() => import("../pages/admin/Reviews"));
const Messages = lazyPage(() => import("../features/chat/pages/Messages"));
const Backup = lazyPage(() => import("../pages/admin/Backup"));
const Maintenance = lazyPage(() => import("../pages/admin/Maintenance"));
const Admins = lazyPage(() => import("../pages/admin/Admins"));
const Analytics = lazyPage(() => import("../pages/admin/Analytics"));
const AuditLog = lazyPage(() => import("../features/audit/pages/AuditLog"));
const SignInCodes = lazyPage(() => import("../features/otp/pages/SignInCodes"));
const LandingPageEditor = lazyPage(() => import("../pages/admin/LandingPage"));
const NoAccess = lazyPage(() => import("../pages/admin/NoAccess"));

const ChefLogin = lazyPage(() => import("../pages/chef/ChefLogin"));
const ChefDashboard = lazyPage(
  () => import("../features/kitchen/pages/ChefDashboard"),
);

export default function App() {
  useSiteBranding();

  return (
    <AppProviders>
      <ErrorBoundary>
        <BrowserRouter>
          <RouteProgress />
          <SearchIndexing />
          <MaintenanceGate>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/order" element={<TableLogin />} />
              <Route path="/order/track" element={<TrackOrder />} />
              <Route path="/bill/:token" element={<PublicBill />} />
              <Route path="/feedback" element={<Feedback />} />
              <Route path="/book" element={<BookTable />} />
              <Route path="/menu-card" element={<MenuCard />} />
              <Route
                path="/order/details"
                element={<Navigate to="/order/menu" replace />}
              />
              <Route
                path="/order/menu"
                element={
                  <ProtectedRoute role="table" redirectTo="/order">
                    <Menu />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/order/invoice"
                element={
                  <ProtectedRoute role="table" redirectTo="/order">
                    <CustomerInvoice />
                  </ProtectedRoute>
                }
              />

              {/* Self-order kiosk (paired device, no login) and the pickup TV (public, numbers only). */}
              <Route path="/kiosk" element={<Kiosk />} />
              <Route path="/pickup" element={<PickupBoard />} />
              <Route path="/display/:code" element={<DisplayScreen />} />

              <Route
                path="/pos/login"
                element={<StaffLogin kind="cashier" />}
              />
              <Route
                path="/captain/login"
                element={<StaffLogin kind="captain" />}
              />
              <Route
                path="/inventory/login"
                element={<StaffLogin kind="inventory" />}
              />
              <Route
                path="/inventory"
                element={
                  <ProtectedRoute role="admin" redirectTo="/inventory/login">
                    <AdminProfileProvider>
                      <RequireModule module="inventory">
                        <InventoryApp />
                      </RequireModule>
                    </AdminProfileProvider>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/pos"
                element={
                  <ProtectedRoute role="admin" redirectTo="/pos/login">
                    <AdminProfileProvider>
                      <RequireModule module="pos">
                        <Pos />
                      </RequireModule>
                    </AdminProfileProvider>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/captain"
                element={
                  <ProtectedRoute role="admin" redirectTo="/captain/login">
                    <AdminProfileProvider>
                      <RequireModule module="captain">
                        <Captain />
                      </RequireModule>
                    </AdminProfileProvider>
                  </ProtectedRoute>
                }
              />
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route
                path="/admin/forgot-password"
                element={<ForgotPassword />}
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute role="admin" redirectTo="/admin/login">
                    <AdminLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<AdminHomeRedirect />} />
                <Route
                  path="dashboard"
                  element={
                    <RequireModule module="dashboard">
                      <Dashboard />
                    </RequireModule>
                  }
                />
                <Route
                  path="categories"
                  element={
                    <RequireModule module="categories">
                      <Categories />
                    </RequireModule>
                  }
                />
                <Route
                  path="subcategories"
                  element={
                    <RequireModule module="subcategories">
                      <Subcategories />
                    </RequireModule>
                  }
                />
                <Route
                  path="food-items"
                  element={
                    <RequireModule module="foodItems">
                      <FoodItems />
                    </RequireModule>
                  }
                />
                <Route
                  path="tables"
                  element={
                    <RequireModule module="tables">
                      <Tables />
                    </RequireModule>
                  }
                />
                <Route
                  path="qr-codes"
                  element={
                    <RequireModule module="qrCodes">
                      <QrCodes />
                    </RequireModule>
                  }
                />
                <Route
                  path="kot"
                  element={
                    <RequireModule module="kot">
                      <AdminKot />
                    </RequireModule>
                  }
                />
                <Route
                  path="messages"
                  element={
                    <RequireModule module="messages">
                      <Messages />
                    </RequireModule>
                  }
                />
                <Route
                  path="chefs"
                  element={
                    <RequireModule module="chefs">
                      <Chefs />
                    </RequireModule>
                  }
                />
                <Route
                  path="orders"
                  element={
                    <RequireModule module="orders">
                      <Orders />
                    </RequireModule>
                  }
                />
                <Route
                  path="shifts"
                  element={
                    <RequireModule module="dayClose">
                      <Shifts />
                    </RequireModule>
                  }
                />
                <Route
                  path="day-close"
                  element={
                    <RequireModule module="dayClose">
                      <DayClose />
                    </RequireModule>
                  }
                />
                <Route
                  path="customers"
                  element={
                    <RequireModule module="customers">
                      <Customers />
                    </RequireModule>
                  }
                />
                <Route
                  path="bookings"
                  element={
                    <RequireModule module="bookings">
                      <Bookings />
                    </RequireModule>
                  }
                />
                <Route
                  path="inventory"
                  element={
                    <RequireModule module="inventory">
                      <Inventory />
                    </RequireModule>
                  }
                />
                <Route
                  path="printing"
                  element={
                    <RequireModule module="printing">
                      <Printing />
                    </RequireModule>
                  }
                />
                <Route
                  path="kiosks"
                  element={
                    <RequireModule module="kiosks">
                      <KioskAdmin />
                    </RequireModule>
                  }
                />
                <Route
                  path="staff"
                  element={
                    <RequireModule module="staff">
                      <Staff />
                    </RequireModule>
                  }
                />
                <Route
                  path="displays"
                  element={
                    <RequireModule module="displays">
                      <Displays />
                    </RequireModule>
                  }
                />
                <Route
                  path="refunds"
                  element={
                    <RequireModule module="refunds">
                      <Refunds />
                    </RequireModule>
                  }
                />
                <Route
                  path="gst"
                  element={
                    <RequireModule module="gst">
                      <Gst />
                    </RequireModule>
                  }
                />
                <Route
                  path="invoices"
                  element={
                    <RequireModule module="invoices">
                      <Invoices />
                    </RequireModule>
                  }
                />
                <Route
                  path="orders/:orderId"
                  element={
                    <RequireModule module="orders">
                      <OrderDetail />
                    </RequireModule>
                  }
                />
                <Route
                  path="delivery/new"
                  element={
                    <RequireModule module="orders">
                      <NewOrder />
                    </RequireModule>
                  }
                />
                <Route
                  path="team"
                  element={
                    <RequireModule module="team">
                      <Team />
                    </RequireModule>
                  }
                />
                <Route
                  path="awards"
                  element={
                    <RequireModule module="awards">
                      <Awards />
                    </RequireModule>
                  }
                />
                <Route
                  path="banners"
                  element={
                    <RequireModule module="banners">
                      <Banners />
                    </RequireModule>
                  }
                />
                <Route
                  path="coupons"
                  element={
                    <RequireModule module="coupons">
                      <Coupons />
                    </RequireModule>
                  }
                />
                <Route
                  path="reviews"
                  element={
                    <RequireModule module="reviews">
                      <Reviews />
                    </RequireModule>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <RequireModule module="settings">
                      <RestaurantSettings />
                    </RequireModule>
                  }
                />
                <Route path="maintenance" element={<Maintenance />} />
                <Route
                  path="backup"
                  element={
                    <RequireModule module="backup">
                      <Backup />
                    </RequireModule>
                  }
                />
                <Route
                  path="landing"
                  element={
                    <RequireModule module="landing">
                      <LandingPageEditor />
                    </RequireModule>
                  }
                />
                <Route
                  path="admins"
                  element={
                    <RequireModule module="admins">
                      <Admins />
                    </RequireModule>
                  }
                />
                <Route
                  path="sign-in-codes"
                  element={
                    <RequireModule module="admins">
                      <SignInCodes />
                    </RequireModule>
                  }
                />
                <Route
                  path="analytics"
                  element={
                    <RequireModule module="analytics">
                      <Analytics />
                    </RequireModule>
                  }
                />
                <Route
                  path="audit"
                  element={
                    <RequireModule module="audit">
                      <AuditLog />
                    </RequireModule>
                  }
                />
                <Route path="change-password" element={<ChangePassword />} />
                <Route path="no-access" element={<NoAccess />} />
              </Route>

              <Route path="/chef/login" element={<ChefLogin />} />
              <Route
                path="/chef/dashboard"
                element={
                  <ProtectedRoute role="chef" redirectTo="/chef/login">
                    <ChefDashboard />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
          </MaintenanceGate>
        </BrowserRouter>
      </ErrorBoundary>
    </AppProviders>
  );
}
