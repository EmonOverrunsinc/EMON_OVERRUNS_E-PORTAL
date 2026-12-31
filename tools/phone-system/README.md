# Office phones on your own Ubuntu PC

The Ubuntu PC connects the office phones to each other. Each Android phone with the free **Linphone** app gets a short
number (101, 102, 103 …). Calls are free and stay inside the office network. EMON OVERRUNS ONE shows a **Call** button that opens
Linphone with the right number.

| It can | It can't |
|---|---|
| Call between the office phones on the office WiFi | Call normal numbers (0917 …): the phone's own SIM does that, also from a Call button in EMON OVERRUNS ONE |
| Use the store VPN later (`sudo emon-phone allow`) | Work when the Ubuntu PC is off |
| Keep the standby portal on this PC closed to the office WiFi: only the call ports are opened | Be reached from the internet, and it must stay so |

**Never open port 5060 to the internet, and make no port forwarding for it in the router.** Phone systems that are open
to the internet get attacked.

## 1. The Ubuntu PC (one time)

1. In the router, reserve the address of the Ubuntu PC (for example 192.168.1.200), so it never changes.
2. Open **Terminal**, type `sudo -v`, press Enter and type the PC password.
3. Paste this line and press Enter:
   ```
   cd ~/eportal && git pull && sudo bash tools/phone-system/install.sh
   ```
   If it says there is no folder `eportal`, paste this one first:
   ```
   git clone --depth 1 https://github.com/EmonOverrunsinc/EMON_OVERRUNS_E-PORTAL.git ~/eportal
   ```
4. At the end it shows the username, password and domain of each phone. Keep them private.

Running it again is safe: the numbers and passwords stay.

## 2. Each Android phone

1. Connect the phone to the office WiFi and install **Linphone** from the Play Store.
2. Choose **Use a third party SIP account** and type the **Username**, **Password** and **Domain** of that phone, and
   **Transport: UDP**. (`sudo emon-phone cards` shows them again.)
3. In Linphone's settings, turn on **Keep app alive using Service**, so calls ring when the screen is off.
4. In the Android settings, turn off battery optimisation for Linphone.
5. Dial **600**: after the message you hear your own voice. Then dial another phone, for example 102.

If Android asks which app opens a normal phone number, choose **Phone**, then **Always**.

## 3. In EMON OVERRUNS ONE

**Settings › Office Phones › Edit**: write the address of the Ubuntu PC (the Domain) and choose who has which number.
The Call buttons then appear in the employee's page and in Messages. No password is kept in EMON OVERRUNS ONE. (Needs SQL 343.)

## Commands

| Command | What it does |
|---|---|
| `sudo emon-phone status` | Which phones are connected |
| `sudo emon-phone cards` | What to type in Linphone, for every phone |
| `sudo emon-phone add 104 STORE 1` | A new phone |
| `sudo emon-phone rename 102 FRONT DESK` | Another name |
| `sudo emon-phone password 102` | A new password, when a phone was lost |
| `sudo emon-phone remove 104` | The phone cannot call any more |
| `sudo emon-phone allow 10.8.0.0/24` | Another private network, for example the store VPN |
| `sudo emon-phone refresh` | After the network of the PC changed |
