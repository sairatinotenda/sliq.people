SLIQ PEOPLE - company version (student concept, not yet security-reviewed)

Run it
1. Install Node.js 18 or newer (nodejs.org).
2. In this folder run:  node server.js
3. Open http://localhost:3000 . The first screen creates the HR administrator.
4. Add employees one by one, or import a CSV (Import & export > Download template).
5. Open Employees > Edit > "Set password" so each person can sign in.

Let colleagues use it (same office network)
   HOST=0.0.0.0 node server.js   then share http://<this-computer-address>:3000

Data is saved in the data/ folder (db.json plus db.json.previous). Copy that folder to back up.

Before real staff data goes in
- Put it behind HTTPS (a reverse proxy such as Caddy or nginx), then start with HTTPS=1.
- Have IT review it: there is no email password reset, no two-factor sign-in, and no
  PF/TDS payroll calculation. Passwords are hashed; sessions last 8 hours.
- Indian data-protection rules (DPDP 2025) apply to employee personal data.
