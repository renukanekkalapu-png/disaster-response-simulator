import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import Emergencies from "./pages/Emergencies";
import History from "./pages/History";
import Overview from "./pages/Overview";
import Teams from "./pages/Teams";

// Heavy pages (Three.js, visualisers) are code-split.
const MapPage = lazy(() => import("./pages/MapPage"));
const Lab = lazy(() => import("./pages/Lab"));
const Replay = lazy(() => import("./pages/Replay"));

function Loading() {
  return <div className="py-24 text-center text-sm text-muted">Loading…</div>;
}

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/emergencies" element={<Emergencies />} />
          <Route path="/teams" element={<Teams />} />
          <Route path="/history" element={<History />} />
          <Route path="/lab" element={<Lab />} />
          <Route path="/replay" element={<Replay />} />
          <Route path="*" element={<Overview />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
