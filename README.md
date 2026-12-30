# Nirmal Enterprises: EV Showroom Website

```text
D:\NIRMAL_WEBSITE\
├── code\                      # Everything in here goes live
│   ├── index.html             # The website
│   ├── admin.html/.css/.js    # Live admin portal (your-site/admin.html)
│   └── site-config.js         # Connects both to your Supabase database
├── supabase\
│   ├── setup.sql              # Creates the database (run once)
│   └── add-admin.sql          # Gives a person admin access
├── data\                      # Spreadsheets and exported enquiries (never published)
└── start-local.bat            # Preview the site on this computer
```

## Set up the admin portal (once)
1. Create a free account and a new project at https://supabase.com. Choose the Mumbai region.
2. Open **SQL Editor**, paste all of `supabase\setup.sql` and click **Run**.
3. Open **Authentication > Users > Add user**. Enter your email and a strong password, and tick **Auto Confirm User**.
4. In **SQL Editor**, paste `supabase\add-admin.sql`, put in the same email and click **Run**. It should return one row.
5. In the Authentication sign-in settings, turn off new user sign-ups.
6. In the project's API settings, copy the **Project URL** and the **publishable** (or `anon`) key into `code\site-config.js`.
   Never use the `secret` or `service_role` key there.
7. Drag the `code` folder into Netlify again.

Then open `https://YOUR-SITE.netlify.app/admin.html`, or click **Staff login** at the bottom of the website.

## Using the portal
- **Enquiries:** see new enquiries, set a status, add notes, download a CSV.
- **Vehicles:** add, edit, hide or delete vehicles and upload photos. No new Netlify upload is needed.
- **Contact details:** phone, WhatsApp, email, address, hours and map.
- **Activity:** who changed what and when, plus sign-ins and downloads. It cannot be edited from the portal.

To add another person, repeat steps 3 and 4 with their email. Give everyone their own login so the activity history is accurate.
If someone forgets their password, they can use **Forgot password?** on the sign-in screen (make sure your live site URL is set under Supabase **Authentication > URL Configuration**), or you can reset it in Supabase under Authentication > Users.

## Deploy to Netlify
1. Drag the `code` folder to https://app.netlify.com/drop.
2. For email alerts, enable form detection under **Forms**, upload again, and add an email notification for the `enquiry` form.
3. Send a test enquiry on the live site. Check that it appears in the portal and in Netlify Forms.

If Supabase cannot be reached, the website shows the vehicles and contact details built into `code\index.html`,
so keep `SHOWROOM_CONFIG` there up to date too.
