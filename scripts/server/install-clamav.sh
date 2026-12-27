#!/bin/sh
# Virus check for films that are saved to a device: ClamAV from Debian on this machine. Run as root.
# The web service asks it through its local socket; nothing listens on the network. Until it answers, saving films is refused.
# It keeps about 1.3 GB of memory for its signatures, which update by themselves.
set -eu
SOCKET=/run/clamav/clamd.ctl
CONFIG=/etc/clamav/clamd.conf
DEBIAN_FRONTEND=noninteractive apt-get install -y -q clamav-daemon clamav-freshclam >/dev/null
# One copy of the signatures in memory, also while they update; the service sends pieces of 20 MB.
set_option() { sed -i "/^$1 /d" "$CONFIG"; echo "$1 $2" >> "$CONFIG"; }
set_option ConcurrentDatabaseReload no
set_option StreamMaxLength 25M
set_option MaxThreads 2
grep -qE "^LocalSocket (/var)?$SOCKET\$" "$CONFIG" || { echo "ClamAV uses another socket than $SOCKET."; exit 1; }
if grep -q '^TCPSocket' "$CONFIG"; then echo "ClamAV listens on the network. Remove TCPSocket from $CONFIG."; exit 1; fi
systemctl enable -q clamav-freshclam clamav-daemon.socket clamav-daemon
systemctl restart clamav-freshclam
# The first signatures take a few minutes; the daemon starts only once they are here.
i=0
until ls /var/lib/clamav/main.c?d /var/lib/clamav/daily.c?d >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -le 120 ] || { echo "The virus signatures did not arrive."; exit 1; }; sleep 5
done
systemctl restart clamav-daemon.socket clamav-daemon
# Ask as the web service's own user: a harmless text passes and the standard test text is found.
runuser -u familyhub-writer -- python3 - "$SOCKET" <<'PY'
import socket, struct, sys, time

def ask(data):
    for _ in range(60):
        try:
            with socket.socket(socket.AF_UNIX) as link:
                link.settimeout(60)
                link.connect(sys.argv[1])
                link.sendall(b'zINSTREAM\0' + struct.pack('!I', len(data)) + data + struct.pack('!I', 0))
                return link.recv(1024).rstrip(b'\0').decode()
        except OSError:
            time.sleep(2)
    sys.exit('The scanner does not answer.')

test = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-' + 'TEST-FILE!$H+H*'
if ask(b'hello') != 'stream: OK' or not ask(test.encode()).endswith(' FOUND'):
    sys.exit('The scanner gave a wrong answer.')
print('The virus check works.')
PY
