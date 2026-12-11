# Local CONNECT forward proxy (diagnostic): Chromium -> 127.0.0.1:18081 -> egress proxy.
# Forwards CONNECT bytes unchanged. No credentials stored or logged.
import socket, threading

UPSTREAM_HOST = 'hatch-egress-proxy'
UPSTREAM_PORT = 3128

def relay(a, b):
    try:
        while True:
            data = a.recv(65536)
            if not data:
                break
            b.sendall(data)
    except OSError:
        pass
    finally:
        try: b.shutdown(socket.SHUT_WR)
        except OSError: pass

def handle(conn):
    try:
        buf = b''
        while b'\r\n\r\n' not in buf:
            chunk = conn.recv(4096)
            if not chunk:
                conn.close(); return
            buf += chunk
        head, rest = buf.split(b'\r\n\r\n', 1)
        up = socket.create_connection((UPSTREAM_HOST, UPSTREAM_PORT), timeout=15)
        up.sendall(head + b'\r\n\r\n' + rest)
        resp = b''
        while b'\r\n\r\n' not in resp:
            chunk = up.recv(4096)
            if not chunk:
                break
            resp += chunk
        conn.sendall(resp)
        t1 = threading.Thread(target=relay, args=(conn, up), daemon=True)
        t2 = threading.Thread(target=relay, args=(up, conn), daemon=True)
        t1.start(); t2.start()
        t1.join(60); t2.join(60)
    except OSError:
        pass
    finally:
        try: conn.close()
        except OSError: pass

srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('127.0.0.1', 18081))
srv.listen(50)
print('forward proxy listening 127.0.0.1:18081', flush=True)
while True:
    conn, _ = srv.accept()
    threading.Thread(target=handle, args=(conn,), daemon=True).start()
