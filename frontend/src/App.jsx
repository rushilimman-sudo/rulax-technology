import React, { useEffect } from 'react';
import AIChatScreen from './pages/AIChatScreen';

export default function App() {
  useEffect(() => {
    document.title = 'RULAX TECHNOLOGY — AI Assistant';
  }, []);

  return <AIChatScreen />;
}
