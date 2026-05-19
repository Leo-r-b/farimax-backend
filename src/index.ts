import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';

async function main() {
  const { httpServer, close } = await createApp();

  httpServer.listen(PORT, HOST, () => {
    console.log(`Farimax server running on http://${HOST}:${PORT}`);
    console.log('Socket.IO ready for real-time updates');
  });

  process.on('SIGINT', () => {
    console.log('Shutting down (SIGINT)...');
    close();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    console.log('Shutting down (SIGTERM)...');
    close();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});