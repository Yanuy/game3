import type { JSX } from 'preact';
import { LocationProvider, Router, Route, useLocation } from 'preact-iso';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { Home } from './pages/Home';
import { Browse } from './pages/Browse';
import { GameDetail } from './pages/GameDetail';
import { Play } from './pages/Play';
import { NotFound } from './pages/NotFound';

function Shell(): JSX.Element {
  const { path } = useLocation();
  const immersive = path.startsWith('/play/');

  return (
    <>
      {!immersive && <Header />}
      <Router onRouteChange={() => window.scrollTo(0, 0)}>
        <Route path="/" component={Home} />
        <Route path="/browse" component={Browse} />
        <Route path="/game/:id" component={GameDetail} />
        <Route path="/play/:id" component={Play} />
        <Route default component={NotFound} />
      </Router>
      {!immersive && <Footer />}
    </>
  );
}

export function App(): JSX.Element {
  return (
    <LocationProvider>
      <Shell />
    </LocationProvider>
  );
}
