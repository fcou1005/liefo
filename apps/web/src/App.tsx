import { DispatchPage } from './pages/Dispatch';
import { HomePage } from './pages/Home';
import { useHashPath } from './router';

export function App() {
  const path = useHashPath();
  if (path === '/dispatch') return <DispatchPage />;
  if (path === '/') return <HomePage />;
  return (
    <div className="home">
      <h1>Seite nicht gefunden</h1>
      <p>
        Für <code>#{path}</code> gibt es (noch) keine Ansicht. <a href="#/">Zur Übersicht</a>
      </p>
    </div>
  );
}
