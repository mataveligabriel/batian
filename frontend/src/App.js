import React, { useEffect } from "react";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { TerminalProvider } from "@/context/TerminalContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import Layout from "@/components/Layout";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import Devices from "@/pages/Devices";
import Terminal from "@/pages/Terminal";
import Batch from "@/pages/Batch";
import LookingGlass from "@/pages/LookingGlass";
import OltScript from "@/pages/OltScript";
import Winbox from "@/pages/Winbox";
import TrafficEng from "@/pages/TrafficEng";
import Backbone from "@/pages/Backbone";
import PublicLookingGlass from "@/pages/PublicLookingGlass";
import TvMaps from "@/pages/TvMaps";
import AvailPublic from "@/pages/AvailPublic";
import OpsPublic from "@/pages/OpsPublic";
import DashWall from "@/pages/DashWall";
import OpsPanels from "@/pages/OpsPanels";
import Rpki from "@/pages/Rpki";
import Rdp from "@/pages/Rdp";
import RemoteAccess from "@/pages/RemoteAccess";
import IpLog from "@/pages/IpLog";
import Dwdm from "@/pages/Dwdm";
import DwdmPublic from "@/pages/DwdmPublic";
import RemoteView from "@/pages/RemoteView";
import Agents from "@/pages/Agents";
import SshKey from "@/pages/SshKey";
import Sessions from "@/pages/Sessions";
import Users from "@/pages/Users";
import Backups from "@/pages/Backups";
import Maps from "@/pages/Maps";
import Dashboards from "@/pages/Dashboards";
import Flow from "@/pages/Flow";
import Settings from "@/pages/Settings";
import Incidents from "@/pages/Incidents";
import Logs from "@/pages/Logs";
import Probes from "@/pages/Probes";
import Cameras from "@/pages/Cameras";
import Sla, { SlaReport } from "@/pages/Sla";
import Maint from "@/pages/Maint";
import Bgp from "@/pages/Bgp";
import BgpDoc from "@/pages/BgpDoc";
import Availability from "@/pages/Availability";
import KmzMaps from "@/pages/KmzMaps";
import ServerHealth from "@/pages/ServerHealth";
import Gpon from "@/pages/Gpon";
import AccessClient from "@/pages/AccessClient";
import Compliance from "@/pages/Compliance";
import CmdPolicy from "@/pages/CmdPolicy";
import Siem from "@/pages/Siem";
import LoginAnom from "@/pages/LoginAnom";
import ThreatIntel from "@/pages/ThreatIntel";
import CertBr from "@/pages/CertBr";
import Cves from "@/pages/Cves";
import Sso from "@/pages/Sso";
import Tacacs from "@/pages/Tacacs";
import Ftp from "@/pages/Ftp";
import Virt from "@/pages/Virt";
import Nas from "@/pages/Nas";
import Mtr from "@/pages/Mtr";
import StatusPage from "@/pages/StatusPage";
import Capacity from "@/pages/Capacity";
import PopInfra from "@/pages/PopInfra";
import Iperf from "@/pages/Iperf";
import MacTrack from "@/pages/MacTrack";
import FiberLocate from "@/pages/FiberLocate";
import Provision from "@/pages/Provision";
import NocCommands from "@/pages/NocCommands";
import Ipam from "@/pages/Ipam";
import WebAccess from "@/pages/WebAccess";

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return <Navigate to={user ? "/dashboard" : "/login"} replace />;
}

function ProtectedShell() {
  return (
    <ProtectedRoute>
      <TerminalProvider>
        <Layout />
      </TerminalProvider>
    </ProtectedRoute>
  );
}

function App() {
  // Looking Glass público: página avulsa, sem login e sem o resto do app
  if (window.location.pathname.replace(/\/+$/, "") === "/looking-glass") return <PublicLookingGlass />;
  const tv = window.location.pathname.match(/^\/tv\/([\w-]{20,100})\/?$/);   // telão público (link sem login)
  if (tv) return <TvMaps token={tv[1]} />;
  const disp = window.location.pathname.match(/^\/disp\/([\w-]{20,100})\/?$/);   // mapa de disponibilidade sem login
  if (disp) return <AvailPublic token={disp[1]} />;
  const ops = window.location.pathname.match(/^\/ops\/([\w-]{20,100})\/?$/);   // painel de operação sem login
  if (ops) return <OpsPublic token={ops[1]} />;
  const optico = window.location.pathname.match(/^\/optico\/([\w-]{20,100})\/?$/);   // tela de DWDM sem login
  if (optico) return <DwdmPublic token={optico[1]} />;
  const wall = window.location.pathname.match(/^\/wall\/([\w-]{20,100})\/?$/);   // tela de gráficos sem login
  if (wall) return <DashWall token={wall[1]} />;
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<Login />} />
          <Route path="/sla/report" element={<ProtectedRoute><SlaReport /></ProtectedRoute>} />
          <Route path="/wall/d/:id" element={<ProtectedRoute><DashWall /></ProtectedRoute>} />
          <Route path="/remote/view/:id" element={<ProtectedRoute><RemoteView /></ProtectedRoute>} />
          <Route element={<ProtectedShell />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/incidents" element={<Incidents />} />
            <Route path="/soc/incidents" element={<Incidents key="soc" area="soc" />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/probes" element={<Probes />} />
            <Route path="/cameras" element={<Cameras />} />
            <Route path="/paineis" element={<OpsPanels />} />
            <Route path="/sla" element={<Sla />} />
            <Route path="/maint" element={<Maint />} />
            <Route path="/bgp-monitor" element={<Bgp />} />
            <Route path="/bgp-doc" element={<BgpDoc />} />
            <Route path="/disponibilidade" element={<Availability />} />
            <Route path="/dwdm" element={<Dwdm />} />
            <Route path="/mtr" element={<Mtr />} />
            <Route path="/status" element={<StatusPage />} />
            <Route path="/capacidade" element={<Capacity />} />
            <Route path="/pops" element={<PopInfra />} />
            <Route path="/banda" element={<Iperf />} />
            <Route path="/mac" element={<MacTrack />} />
            <Route path="/fibra" element={<FiberLocate />} />
            <Route path="/provisionamento" element={<Provision />} />
            <Route path="/comandos" element={<NocCommands />} />
            <Route path="/kmz" element={<KmzMaps />} />
            <Route path="/servidor" element={<ProtectedRoute adminOnly><ServerHealth /></ProtectedRoute>} />
            <Route path="/gpon" element={<Gpon />} />
            <Route path="/acesso/cliente" element={<AccessClient />} />
            <Route path="/acesso/ips" element={<IpLog />} />
            <Route path="/compliance" element={<Compliance />} />
            <Route path="/soc/commands" element={<CmdPolicy />} />
            <Route path="/soc/siem" element={<Siem />} />
            <Route path="/soc/logins" element={<LoginAnom />} />
            <Route path="/soc/threat" element={<ThreatIntel />} />
            <Route path="/soc/certbr" element={<CertBr />} />
            <Route path="/soc/cves" element={<Cves />} />
            <Route path="/soc/sso" element={<Sso />} />
            <Route path="/soc/tacacs" element={<Tacacs />} />
            <Route path="/ftp" element={<Ftp />} />
            <Route path="/virt" element={<Virt />} />
            <Route path="/nas" element={<Nas />} />
            <Route path="/ipam" element={<Ipam />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/terminal" element={<Terminal />} />
            <Route path="/terminal/:deviceId" element={<Terminal />} />
            <Route path="/web" element={<WebAccess />} />
            <Route path="/batch" element={<Batch />} />
            <Route path="/lg" element={<LookingGlass />} />
            <Route path="/olt-script" element={<OltScript />} />
            <Route path="/winbox" element={<Winbox />} />
            <Route path="/te" element={<TrafficEng />} />
            <Route path="/backbone" element={<Backbone />} />
            <Route path="/rpki" element={<Rpki />} />
            <Route path="/rdp" element={<Rdp />} />
            <Route path="/remote" element={<RemoteAccess />} />
            <Route path="/agents" element={<Agents />} />
            <Route path="/ssh-key" element={<SshKey />} />
            <Route path="/sessions" element={<Sessions />} />
            <Route path="/backups" element={<Backups />} />
            <Route path="/maps" element={<Maps />} />
            <Route path="/dashboards" element={<Dashboards />} />
            <Route path="/flow" element={<Flow />} />
            <Route path="/settings" element={<ProtectedRoute adminOnly><Settings /></ProtectedRoute>} />
            {/* Automação foi para Configurações (links antigos e alertas continuam funcionando) */}
            <Route path="/automation" element={<Navigate to="/settings?tab=automacao" replace />} />
            <Route path="/users" element={<ProtectedRoute adminOnly><Users /></ProtectedRoute>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
