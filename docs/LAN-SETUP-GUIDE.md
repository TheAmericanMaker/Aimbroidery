# Multi-Workstation LAN Setup Guide

Set up multiple workstations in your embroidery shop sharing the same data over your local network. One machine acts as the "server" running PostgreSQL, and other machines connect to it.

**Requirements:** A self-managed PostgreSQL server and network access between workstations. No hosted account or local license is required.

---

## Overview

```
┌─────────────────────┐       ┌─────────────────────┐
│  Server Workstation  │       │  Client Workstation  │
│  (runs PostgreSQL)   │◄─────►│  (connects over LAN) │
│  + Aimbroidery app    │  LAN  │  + Aimbroidery app    │
└─────────────────────┘       └─────────────────────┘
                                        ▲
                                        │ LAN
                              ┌─────────────────────┐
                              │  Client Workstation  │
                              │  (connects over LAN) │
                              │  + Aimbroidery app    │
                              └─────────────────────┘
```

- The **server** machine runs PostgreSQL and the Aimbroidery app
- **Client** machines run only the Aimbroidery app and point to the server's IP address
- All machines must be on the same local network (WiFi or Ethernet)
- Data is shared in real-time — all workstations see the same orders, customers, designs, and invoices

---

## Step 1: Install PostgreSQL on the Server Machine

### Windows

1. Download the PostgreSQL installer from https://www.postgresql.org/download/windows/
2. Run the installer (the "PostgreSQL for Windows by EDB" installer is recommended)
3. During installation:
   - **Choose a password** for the `postgres` superuser — write this down, you'll need it later
   - **Keep the default port** (5432) unless you have a reason to change it
   - Leave everything else as default
4. Complete the installation. PostgreSQL will start automatically as a Windows service.

### Verify Installation

Open a command prompt and run:

```
psql -U postgres
```

Enter the password you chose during installation. If you see the `postgres=#` prompt, PostgreSQL is running. Type `\q` to exit.

---

## Step 2: Create the Aimbroidery Database

Open a command prompt (or PowerSQL Shell) and run these commands:

```sql
psql -U postgres
```

Enter your PostgreSQL password, then run:

```sql
CREATE DATABASE aimbroidery;
CREATE USER aimbroidery WITH PASSWORD 'your-chosen-password';
GRANT ALL PRIVILEGES ON DATABASE aimbroidery TO aimbroidery;
ALTER DATABASE aimbroidery OWNER TO aimbroidery;
\q
```

Replace `your-chosen-password` with a strong password. Write down:
- **Database name:** `aimbroidery`
- **Username:** `aimbroidery`
- **Password:** (whatever you chose)
- **Port:** `5432` (default)

---

## Step 3: Allow Network Connections

By default, PostgreSQL only accepts connections from the local machine. You need to open it up to your local network.

### Find the PostgreSQL Config Files

On Windows, they're typically at:
```
C:\Program Files\PostgreSQL\16\data\
```

(Replace `16` with your installed version number.)

### Edit `postgresql.conf`

Open `postgresql.conf` in a text editor (run as Administrator). Find this line:

```
#listen_addresses = 'localhost'
```

Change it to:

```
listen_addresses = '*'
```

This tells PostgreSQL to accept connections from any network interface, not just localhost.

### Edit `pg_hba.conf`

Open `pg_hba.conf` in a text editor (run as Administrator). Add this line at the end:

```
host    aimbroidery    aimbroidery    192.168.0.0/16    scram-sha-256
```

This allows the `aimbroidery` user to connect to the `aimbroidery` database from any `192.168.x.x` address on your local network. If your network uses a different range (e.g., `10.0.x.x`), adjust accordingly:

| Your network | pg_hba.conf entry |
|--------------|-------------------|
| `192.168.x.x` | `192.168.0.0/16` |
| `10.0.x.x` | `10.0.0.0/8` |
| `172.16.x.x` – `172.31.x.x` | `172.16.0.0/12` |

### Restart PostgreSQL

Open Windows Services (press `Win+R`, type `services.msc`, press Enter). Find **postgresql-x64-16** (or similar), right-click, and select **Restart**.

---

## Step 4: Find the Server's IP Address

On the server machine, open a command prompt and run:

```
ipconfig
```

Look for the **IPv4 Address** under your active network adapter (usually `Ethernet` or `Wi-Fi`). It will look like `192.168.1.100` or similar. Write this down — client machines will use it to connect.

**Tip:** For reliability, assign a static IP address to the server machine so the address doesn't change. You can do this in Windows Network Settings or in your router's DHCP reservation settings.

---

## Step 5: Allow PostgreSQL Through Windows Firewall

On the **server** machine:

1. Open **Windows Defender Firewall with Advanced Security** (search for "firewall" in Start menu)
2. Click **Inbound Rules** → **New Rule**
3. Choose **Port** → **Next**
4. Select **TCP**, enter port **5432** → **Next**
5. Select **Allow the connection** → **Next**
6. Check **Private** (uncheck Domain and Public unless needed) → **Next**
7. Name it **PostgreSQL** → **Finish**

---

## Step 6: Configure Aimbroidery on the Server

1. Open Aimbroidery on the server machine
2. Go to **Settings**
3. Scroll to the **Database Connection** section
4. Switch from **Local (SQLite)** to **Network (PostgreSQL)**
5. Enter the connection details:
   - **Host:** `localhost` (since PostgreSQL is on this same machine)
   - **Port:** `5432`
   - **Database:** `aimbroidery`
   - **Username:** `aimbroidery`
   - **Password:** (the password you chose in Step 2)
6. Click **Test Connection** — you should see a green success message
7. Click **Connect & Switch** to activate the PostgreSQL connection

### Migrate Your Existing Data

If you already have data in Aimbroidery (customers, orders, designs, etc.) from using it in single-user mode:

1. After switching to PostgreSQL, click **Migrate SQLite → PostgreSQL**
2. The migration tool will copy all your data table by table with a progress log
3. This is a one-time operation — run it once when first setting up

---

## Step 7: Configure Aimbroidery on Client Machines

1. Install Aimbroidery on each client machine
2. Go to **Settings** → **Database Connection**
3. Switch to **Network (PostgreSQL)**
4. Enter the connection details:
   - **Host:** The server's IP address from Step 4 (e.g., `192.168.1.100`)
   - **Port:** `5432`
   - **Database:** `aimbroidery`
   - **Username:** `aimbroidery`
   - **Password:** (same password from Step 2)
5. Click **Test Connection** to verify
6. Click **Connect & Switch**

The client should now see all the same data as the server. Any changes made on one machine appear on all others.

---

## Workstation Presence

There is no local workstation or concurrent-user limit. PostgreSQL sessions are tracked for presence with a heartbeat every 30 seconds; if a workstation disconnects or crashes, its session is automatically marked stale after 2 minutes.

---

## Troubleshooting

### "Connection refused" when testing from a client

- **Check the server IP:** Make sure you're using the correct IP address (run `ipconfig` on the server)
- **Check the firewall:** Verify the PostgreSQL inbound rule exists and is enabled (Step 5)
- **Check PostgreSQL is running:** Open Windows Services on the server and verify the PostgreSQL service is started
- **Check `listen_addresses`:** Verify `postgresql.conf` has `listen_addresses = '*'` and PostgreSQL was restarted afterward

### "Authentication failed" when connecting

- **Check credentials:** Verify the username, password, and database name match what you created in Step 2
- **Check `pg_hba.conf`:** Make sure the client's IP range is listed and PostgreSQL was restarted after editing

### Client can't see changes made on another machine

- Changes should appear immediately on the next data load (navigating to a page or refreshing)
- If data seems stale, navigate away from the page and back to force a fresh query

### Server machine's IP address changed

If the server's IP address changes (e.g., after a router restart):
1. Find the new IP with `ipconfig` on the server
2. Update the **Host** field in Aimbroidery Settings on each client machine
3. Consider assigning a static IP to prevent this (see Step 4 tip)

### Reverting to single-user mode

If you need to switch back to local SQLite:
1. Go to **Settings** → **Database Connection**
2. Switch back to **Local (SQLite)**
3. Your local SQLite data from before the switch is still intact

**Note:** Changes made in PostgreSQL after the switch will not be in your local SQLite database. If you need to keep that data, you would need to export it first.

---

## Backup Recommendations

- **Back up the PostgreSQL database regularly.** The easiest way is to use `pg_dump`:
  ```
  pg_dump -U aimbroidery aimbroidery > backup_2026-03-23.sql
  ```
- Consider scheduling this as a Windows Task to run daily
- The Aimbroidery auto-backup feature backs up the SQLite database only — PostgreSQL backups must be handled separately
- Store backups on a different drive or network location than the server

---

## Network Requirements

- All machines must be on the same local network (same router/switch)
- Wired Ethernet connections are recommended for reliability, but WiFi works fine for typical usage
- Network latency under 10ms is ideal (standard for any LAN)
- No internet connection is required — everything stays on your local network
