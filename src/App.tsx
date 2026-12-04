import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Home from "./pages/Home";
import Dashboard from "./pages/Dashboard";
import Install from "./pages/Install";
import Auth from "./pages/Auth";
import NotFound from "./pages/NotFound";
import {lazy, Suspense} from "react";
const PurchaseLab = lazy(() => import("./pages/PurchaseLab"));
const AppleSandboxLab = lazy(() => import("./pages/AppleSandboxLab"));
import { AppSession } from "./components/AppSession";
import Onboarding from "./pages/Onboarding";
import { NewAccountGate } from "./components/NewAccountGate";

import { ProAccessProvider } from "./hooks/use-pro-access";

import {AIPrivacyProvider} from './components/AIPrivacy';
import {RecoveryBoundary} from './components/RecoveryBoundary';
import ResetPassword from './pages/ResetPassword';
import AccountPrivacy from './pages/AccountPrivacy';
import SaveProgress from './pages/SaveProgress';
import {PrivacyNotice,SupportPage} from './pages/PublicInformation';
const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <BrowserRouter><RecoveryBoundary><Routes>
        <Route path="/reset-password" element={<ResetPassword/>}/>
        <Route path="/privacy" element={<PrivacyNotice/>}/>
        <Route path="/support" element={<SupportPage/>}/>
        <Route path="*" element={<AppSession><ProAccessProvider><AIPrivacyProvider>
        <NewAccountGate><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/account" element={<AccountPrivacy/>}/>
          <Route path="/save-progress" element={<SaveProgress/>}/>
          <Route path="/onboarding" element={<Onboarding />} />
          {import.meta.env.MODE === "mobile-preview" && <Route path="/onboarding-preview" element={<Onboarding demo />} />}
          {(import.meta.env.DEV || import.meta.env.VITE_IAP_LAB === "1") && <Route path="/purchase-lab" element={<Suspense fallback={<p>Loading purchase tests…</p>}><PurchaseLab /></Suspense>} />}
          {(import.meta.env.DEV || import.meta.env.VITE_IAP_LAB === "1") && <Route path="/apple-sandbox-lab" element={<Suspense fallback={<p>Loading Sandbox tests…</p>}><AppleSandboxLab /></Suspense>} />}
          <Route path="/install" element={<Install />} />
          <Route path="/companion" element={<Navigate to="/dashboard" replace />} />
          {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
          <Route path="*" element={<NotFound />} />
        </Routes></NewAccountGate>
      </AIPrivacyProvider></ProAccessProvider></AppSession>}/></Routes></RecoveryBoundary></BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
