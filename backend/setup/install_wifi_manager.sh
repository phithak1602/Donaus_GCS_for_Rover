#!/usr/bin/env bash
# =============================================================================
#  ติดตั้ง WiFi Manager สำหรับรถ Rover บน Raspberry Pi
#
#  สิ่งที่สคริปต์นี้ทำ
#    1. ตั้งชื่อเครื่องเป็น pi-rover  -> เข้าเว็บผ่าน http://pi-rover.local:8000
#    2. ติดตั้ง avahi-daemon (mDNS) ให้ชื่อ .local ใช้งานได้
#    3. สร้างโปรไฟล์ฮอตสปอต Rover_Setup ใน NetworkManager
#    4. ตั้ง captive portal ให้มือถือเด้งหน้าตั้งค่าเองเมื่อต่อฮอตสปอต
#    5. ติดตั้ง systemd service ให้ backend เริ่มเองตอนเปิดเครื่อง
#
#  วิธีใช้
#    sudo bash backend/setup/install_wifi_manager.sh --hotspot-password "รหัสของคุณ"
#
#  ต้องกำหนด --hotspot-password ทุกครั้ง (อย่างน้อย 8 ตัว) ไม่มีค่าเริ่มต้น
#  เพราะหน้าเว็บไม่มีการล็อกอิน ใครต่อฮอตสปอตได้ก็สั่งรถได้
#  รหัสถูกเก็บใน /etc/rover-gcs.env (อ่านได้เฉพาะ root) ให้ service โหลดตอนเริ่ม
#
#  ต้องใช้กับ Raspberry Pi OS Bookworm ขึ้นไป (ใช้ NetworkManager เป็นค่าเริ่มต้น)
# =============================================================================
set -euo pipefail

HOSTNAME_NEW="pi-rover"
HOTSPOT_SSID="Rover_Setup"
HOTSPOT_PASSWORD=""
APP_PORT="8000"
CAPTIVE_PORTAL="yes"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hostname)          HOSTNAME_NEW="$2"; shift 2 ;;
    --hotspot-ssid)      HOTSPOT_SSID="$2"; shift 2 ;;
    --hotspot-password)  HOTSPOT_PASSWORD="$2"; shift 2 ;;
    --port)              APP_PORT="$2"; shift 2 ;;
    --no-captive-portal) CAPTIVE_PORTAL="no"; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "ไม่รู้จักตัวเลือก: $1"; exit 1 ;;
  esac
done

if [[ -z "$HOTSPOT_PASSWORD" ]]; then
  echo "ต้องกำหนดรหัสผ่านฮอตสปอต:  --hotspot-password \"รหัสของคุณ\""
  echo "(ไม่มีค่าเริ่มต้น เพราะใครต่อฮอตสปอตได้ก็สั่งรถได้)"; exit 1
fi
if [[ ${#HOTSPOT_PASSWORD} -lt 8 ]]; then
  echo "รหัสผ่านฮอตสปอตต้องยาวอย่างน้อย 8 ตัวอักษร (ข้อกำหนดของ WPA2)"; exit 1
fi

if [[ $EUID -ne 0 ]]; then
  echo "กรุณารันด้วย sudo"; exit 1
fi

if ! command -v nmcli >/dev/null 2>&1; then
  echo "ไม่พบ nmcli — เครื่องนี้ไม่ได้ใช้ NetworkManager"
  echo "Raspberry Pi OS Bookworm ขึ้นไปจะมีมาให้ หรือติดตั้งด้วย: apt install network-manager"
  exit 1
fi


BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_DIR="$(dirname "$BACKEND_DIR")"
RUN_USER="${SUDO_USER:-pi}"

echo "==============================================================="
echo " ติดตั้ง WiFi Manager"
echo "   ชื่อเครื่อง   : $HOSTNAME_NEW  (http://$HOSTNAME_NEW.local:$APP_PORT)"
echo "   ฮอตสปอต      : $HOTSPOT_SSID"
echo "   โฟลเดอร์     : $PROJECT_DIR"
echo "   รันในนามผู้ใช้: $RUN_USER"
echo "==============================================================="

# --- 1. ชื่อเครื่อง --------------------------------------------------------
echo "[1/5] ตั้งชื่อเครื่องเป็น $HOSTNAME_NEW"
CURRENT_HOST="$(hostname)"
if [[ "$CURRENT_HOST" != "$HOSTNAME_NEW" ]]; then
  hostnamectl set-hostname "$HOSTNAME_NEW"
  # /etc/hosts ต้องมีชื่อใหม่ ไม่งั้นคำสั่ง sudo จะช้าเพราะ resolve ชื่อตัวเองไม่ได้
  if grep -qE "^127\.0\.1\.1" /etc/hosts; then
    sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$HOSTNAME_NEW/" /etc/hosts
  else
    echo -e "127.0.1.1\t$HOSTNAME_NEW" >> /etc/hosts
  fi
  echo "      เปลี่ยนจาก $CURRENT_HOST -> $HOSTNAME_NEW"
else
  echo "      ชื่อถูกต้องอยู่แล้ว"
fi

# --- 2. mDNS (.local) ------------------------------------------------------
echo "[2/5] ติดตั้ง/เปิด avahi-daemon สำหรับชื่อ .local"
if ! dpkg -s avahi-daemon >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y avahi-daemon
fi
systemctl enable --now avahi-daemon
echo "      เรียบร้อย — จะเข้าถึงได้ที่ http://$HOSTNAME_NEW.local:$APP_PORT"

# --- 3. โปรไฟล์ฮอตสปอต ----------------------------------------------------
echo "[3/5] สร้างโปรไฟล์ฮอตสปอต $HOTSPOT_SSID"
WIFI_IFACE="$(nmcli -t -f DEVICE,TYPE device status | awk -F: '$2=="wifi"{print $1; exit}')"
if [[ -z "$WIFI_IFACE" ]]; then
  echo "      ไม่พบการ์ด WiFi"; exit 1
fi
echo "      ใช้การ์ด: $WIFI_IFACE"

nmcli connection delete "$HOTSPOT_SSID" >/dev/null 2>&1 || true
nmcli connection add type wifi ifname "$WIFI_IFACE" con-name "$HOTSPOT_SSID" \
      autoconnect no ssid "$HOTSPOT_SSID" >/dev/null

# autoconnect no = ไม่ให้ NetworkManager เปิดฮอตสปอตเองตอนบูต
# ปล่อยให้ watchdog ในตัวโปรแกรมเป็นคนตัดสินใจ จะได้ไม่แย่งกับเครือข่ายปกติ
nmcli connection modify "$HOTSPOT_SSID" \
      802-11-wireless.mode ap \
      802-11-wireless.band bg \
      ipv4.method shared \
      wifi-sec.key-mgmt wpa-psk \
      wifi-sec.psk "$HOTSPOT_PASSWORD" >/dev/null
echo "      เรียบร้อย"

# --- 4. Captive portal -----------------------------------------------------
if [[ "$CAPTIVE_PORTAL" == "yes" ]]; then
  echo "[4/5] ตั้ง captive portal"
  mkdir -p /etc/NetworkManager/dnsmasq-shared.d
  # ตอนอยู่โหมดฮอตสปอตไม่มีอินเทอร์เน็ตอยู่แล้ว จึงชี้ทุกโดเมนมาที่ตัวรถ
  # เพื่อให้มือถือเด้งหน้าตั้งค่าขึ้นมาเอง
  cat > /etc/NetworkManager/dnsmasq-shared.d/rover-captive.conf <<EOF
# ชี้ทุกโดเมนมาที่ตัวรถ ใช้เฉพาะตอนเป็นฮอตสปอต (ipv4.method shared)
address=/#/10.42.0.1
EOF

  # ส่งต่อพอร์ต 80 -> พอร์ตของแอป จะได้ไม่ต้องพิมพ์ :8000
  if command -v iptables >/dev/null 2>&1; then
    cat > /etc/systemd/system/rover-captive-redirect.service <<EOF
[Unit]
Description=Rover captive portal port redirect (80 -> $APP_PORT)
After=NetworkManager.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/sbin/iptables -t nat -A PREROUTING -i $WIFI_IFACE -p tcp --dport 80 -j REDIRECT --to-port $APP_PORT
ExecStop=/sbin/iptables -t nat -D PREROUTING -i $WIFI_IFACE -p tcp --dport 80 -j REDIRECT --to-port $APP_PORT

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable --now rover-captive-redirect.service >/dev/null 2>&1 || true
    echo "      เรียบร้อย (พอร์ต 80 -> $APP_PORT)"
  else
    echo "      ข้ามการส่งต่อพอร์ต (ไม่มี iptables)"
  fi
else
  echo "[4/5] ข้าม captive portal ตามที่สั่ง"
fi

# --- 5. systemd service ----------------------------------------------------
echo "[5/5] ติดตั้ง service ให้เริ่มเองตอนเปิดเครื่อง"
PYTHON_BIN="$(command -v python3)"
# ชื่อ/รหัสฮอตสปอตให้โปรแกรมใช้สร้างฮอตสปอตใหม่ถ้าโปรไฟล์หาย — อ่านได้เฉพาะ root
esc() { local v="${1//\\/\\\\}"; printf '%s' "${v//\"/\\\"}"; }
umask 077
cat > /etc/rover-gcs.env <<EOF
GCS_HOTSPOT_SSID="$(esc "$HOTSPOT_SSID")"
GCS_HOTSPOT_PASSWORD="$(esc "$HOTSPOT_PASSWORD")"
EOF
chmod 600 /etc/rover-gcs.env
umask 022
cat > /etc/systemd/system/rover-gcs.service <<EOF
[Unit]
Description=Rover GCS backend (WiFi Manager + MAVLink)
After=NetworkManager.service
Wants=NetworkManager.service

[Service]
Type=simple
User=root
WorkingDirectory=$BACKEND_DIR
EnvironmentFile=/etc/rover-gcs.env
ExecStart=$PYTHON_BIN main.py
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable rover-gcs.service
echo "      เรียบร้อย"

# --- ตรวจว่าผู้ใช้ธรรมดาสั่ง NetworkManager ได้ไหม -------------------------
if ! id -nG "$RUN_USER" 2>/dev/null | grep -qw netdev; then
  usermod -aG netdev "$RUN_USER" 2>/dev/null || true
  echo ""
  echo "หมายเหตุ: เพิ่มผู้ใช้ $RUN_USER เข้ากลุ่ม netdev แล้ว"
  echo "          (service รันด้วย root อยู่แล้วจึงสั่ง NetworkManager ได้)"
fi

cat <<EOF

===============================================================
 ติดตั้งเสร็จเรียบร้อย
===============================================================

เริ่มใช้งาน
    sudo systemctl start rover-gcs
    sudo systemctl status rover-gcs
    journalctl -u rover-gcs -f          # ดู log สด

การเข้าถึงหน้าเว็บ
    ตอนต่อ WiFi ปกติ : http://$HOSTNAME_NEW.local:$APP_PORT
    ตอนเป็นฮอตสปอต   : ต่อ WiFi "$HOTSPOT_SSID" (รหัสตามที่ตั้งตอนติดตั้ง)
                        แล้วเปิด http://$HOSTNAME_NEW.local:$APP_PORT
                        หรือ http://10.42.0.1:$APP_PORT
                        (มือถือส่วนใหญ่จะเด้งหน้าตั้งค่าขึ้นมาเอง)

การทำงานอัตโนมัติ
    เมื่อรถหาเครือข่ายไม่เจอเกิน 30 วินาที จะเปิดฮอตสปอตให้เอง
    เมื่อตั้งค่า WiFi ใหม่แล้วต่อไม่สำเร็จ จะกลับมาเปิดฮอตสปอตคืนอัตโนมัติ

ทดสอบทันที
    sudo nmcli connection up $HOTSPOT_SSID     # เปิดฮอตสปอตเอง
    sudo nmcli connection down $HOTSPOT_SSID   # ปิด

EOF
