import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import AuthGate from './components/AuthGate';
import './styles.css';
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AuthGate>{(me, logout) => <App me={me} onLogout={logout} />}</AuthGate></React.StrictMode>);
