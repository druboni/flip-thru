import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { DownloadProvider, ServerProvider, useServers } from "./lib/store";
import { Downloads, Home, Library, SearchPage, SeriesPage } from "./pages/Browse";
import Reader from "./pages/Reader";
import Servers, { Welcome } from "./pages/Servers";

function Routed() {
  const { loaded, current } = useServers();
  if (!loaded) return null;
  if (!current) return <Welcome />;
  return (
    <Routes>
      <Route path="/read/:serverId/:bookId" element={<Reader />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="/library/:libraryId" element={<Library />} />
        <Route path="/series/:seriesId" element={<SeriesPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/downloads" element={<Downloads />} />
        <Route path="/servers" element={<Servers />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <ServerProvider>
      <DownloadProvider>
        <HashRouter>
          <Routed />
        </HashRouter>
      </DownloadProvider>
    </ServerProvider>
  );
}
