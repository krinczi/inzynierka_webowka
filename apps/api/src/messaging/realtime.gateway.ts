import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({
  namespace: 'realtime',
  cors: {
    origin: (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173').split(','),
    credentials: true
  }
})
export class RealtimeGateway {
  @WebSocketServer()
  private server?: Server;

  publish(channel: string, payload: unknown) {
    this.server?.emit(channel, payload);
  }
}
