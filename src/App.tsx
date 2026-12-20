import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { SettingsProvider } from "./lib/settings";
import { DownloadProvider } from "./lib/downloads";
import { ServerProvider, useServers } from "./lib/store";
import {
  CollectionPage,
  Collections,
  Downloads,
  Home,
  Library,
  ReadListPage,
  ReadLists,
  SearchPage,
  SeriesPage,
} from "./pages/Browse";
import { Bookmarks, StatsPage } from "./pages/Extras";
import Reader from "./pages/Reader";
import Servers, { Welcome } from "./pages/Servers";
import SettingsPage from "./pages/Settings";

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
        <Route path="/collections" element={<Collections />} />
        <Route path="/collections/:collectionId" element={<CollectionPage />} />
        <Route path="/readlists" element={<ReadLists />} />
        <Route path="/readlists/:readListId" element={<ReadListPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/bookmarks" element={<Bookmarks />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/downloads" element={<Downloads />} />
        <Route path="/servers" element={<Servers />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <ServerProvider>
        <DownloadProvider>
          <HashRouter>
            <Routed />
          </HashRouter>
        </DownloadProvider>
      </ServerProvider>
    </SettingsProvider>
  );
}
