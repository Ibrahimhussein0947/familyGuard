import { useCallback, useState } from 'react';
import { setToken } from './api';
import { Dashboard } from './Dashboard';
import { Login } from './Login';

export default function App() {
  const [authed, setAuthed] = useState(false);
  const logout = useCallback(() => { setToken(null); setAuthed(false); }, []);
  return authed ? <Dashboard onLogout={logout} /> : <Login onDone={() => setAuthed(true)} />;
}
