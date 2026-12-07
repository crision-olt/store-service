# Auth Service

Centralized authentication microservice for SSO across multiple applications.

## Frontend and service coverage

The companion `store-frontend` README describes the browser workflows. Keep both
READMEs current when either application changes, including differences between
service capabilities and user-facing flows.

This is a source-level comparison of the whole application, not a runtime
integration guarantee. A missing screen does not necessarily mean a feature
needs one.

| Area                      | Frontend                                                                                                                        | Service and differences                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Staff authentication      | Registration, sign-in, sign-out and blocked-session handling.                                                                   | Staff sessions and administrator approval for new registrations.                                                              |
| Users and access          | User management, roles and permission definitions.                                                                              | Administrator-only user management and role/permission changes; permission definitions are not general action enforcement.    |
| Products and categories   | Search, filtering, create, edit, archive, category and subcategory management.                                                  | Paginated product and category APIs. `GET /products/:id` is not used by the frontend. Neither side provides product restore.  |
| Catalog images            | Upload and edit product, category and subcategory images.                                                                       | Validates, stores and serves uploads; also accepts external image URLs.                                                       |
| Allergens                 | Read-only allergen reference and product assignments.                                                                           | Allergen catalog and product-allergen storage.                                                                                |
| Menus and promotions      | Create/edit definitions and preview prices.                                                                                     | Stores definitions; neither side applies them to table orders.                                                                |
| Invoice discounts         | Create/edit definitions and eligible roles.                                                                                     | Stores definitions; neither side applies them to invoices.                                                                    |
| Tables, zones and maps    | Configure tables and zones; place and edit zone-map elements.                                                                   | Stores table, zone and map configuration and validates changes.                                                               |
| Staff ordering            | Select staff, add/decrease items, close tables and review invoices.                                                             | Stores audited orders and receipts; `GET /ordering/invoices/:id` is not used by the frontend, which uses the invoice list.    |
| Payments                  | Payment transport and a mutation hook exist, but the ordering screen has no payment controls.                                   | Records full, equal-split and itemized payments; no payment-provider integration.                                             |
| Customer ordering         | Public menu, Google sign-in, PIN access, requests, order/payment totals and reviews.                                            | Separate customer sessions, table access, requests, reviews and abuse limits.                                                 |
| Table QR printing         | Preview permanent customer ordering QR codes for every configured table at `/table-qr`; print or save as PDF using the browser. | Uses the existing table list; no PDF endpoint or visit PIN is needed.                                                         |
| Customer moderation       | Staff approve/reject requests, reset PINs, view reviews on `/customer-reviews` and block/unblock customers.                     | Provides those operations. `GET /ordering/tables/:number/requests` is unused by the frontend, which uses the aggregate inbox. |
| Excel export              | Exports the filtered product-table snapshot.                                                                                    | Generates XLSX from submitted rows; it does not independently query the product catalog for this export.                      |
| Service status and events | Displays connection status and responds to staff session and ordering events.                                                   | Exposes status and event streams; the simpler `GET /health` liveness endpoint is for infrastructure, not the status UI.       |
| Browser presentation      | Fullscreen maps, language preference, table virtualization and other interaction state.                                         | These are client-side capabilities rather than missing service endpoints.                                                     |

## Setup

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Setup PostgreSQL:**
   Run these scripts once on a new database.

   ```bash
   createdb auth_sso
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/init.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/products.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/catalog-image-uploads.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/allergens.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/product-allergens.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/offers.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/discounts.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/tables.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/zones.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/zone-maps.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering-close.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering-item-adjustments.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/customer-accounts.sql
   psql -v ON_ERROR_STOP=1 auth_sso -f sql/customer-visits.sql
   ```

3. **Configure environment:**

   ```bash
   cp .env.example .env
   # Set STORE_DB_CONNECTION, JWT_SECRET, CUSTOMER_VISIT_SECRET, GOOGLE_CLIENT_ID and CATALOG_IMAGE_PUBLIC_URL in .env
   ```

   `AUTH_FRONTEND_URL` is the browser origin allowed by CORS (local Vite:
   `http://localhost:5173`), not the API URL.
   `CATALOG_IMAGE_PUBLIC_URL` must be the same public service origin as the
   frontend's `AUTH_SERVICE_URL`. Keep this origin stable across all instances.
   The current frontend sends its origin with uploads and image-bearing saves;
   the service rejects mismatches. Older clients do not send this check, so
   upgrade them and verify the configured origins before deploying this version.
   Set `CATALOG_IMAGE_PUBLIC_ALIASES` to a comma-separated list of every other
   service origin used by catalog image URLs. An undeclared alias is treated as
   an external host, so cleanup can delete images referenced through that alias.
   Check existing URLs and configure the same complete list on every instance
   before deploying this version.
   For multiple service instances, set `REDIS_URL` on every instance to the
   same Redis server. Leave it unset for single-instance local notifications.

4. **Start service:**
   ```bash
   npm start
   ```

The API listens on `http://localhost:3000` by default. In the
frontend, set `AUTH_SERVICE_URL` to that origin
or update it if you change `PORT`. Use the same hostname for both apps
(`localhost`, not a mix of `localhost` and `127.0.0.1`) for the session cookie.

### Code quality

Run Oxlint and Oxfmt with:

```bash
npm run lint
npm run format
npm run format:check
```

`npm run format` applies the configured formatting; `npm run format:check`
reports files that need formatting without changing them.

### Backend architecture

Feature-specific code lives under `src/features/`. HTTP routes in `src/routes/`
handle transport and authentication and delegate feature logic to application
operations. Domain modules contain feature rules and input validation, while
infrastructure modules handle persistence and external services. Simpler
features use only the layers they need.

Existing model and utility entry points remain available for shared consumers.
Database transactions, event handling and authentication middleware remain
shared where multiple features depend on them.

### Existing product databases

Before starting the updated service on a database created before product archiving,
run:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/products-archived.sql
```

This adds nullable archive metadata, preserves existing product data, and is safe
to run again. New databases already include it in `sql/products.sql`.

After deploying the stock-free service, run this migration on existing databases:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/products-remove-stock.sql
```

This permanently removes stored stock values without deleting products. Back up
the database first. New databases do not need this migration.

### User names and colors

Before deploying the profile-aware service on an existing database, run:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/user-profiles.sql
```

This repeatable migration preserves accounts, passwords, roles and blocking state.
It initializes existing first names from the email prefix, with an empty surname
and black color, without replacing previously edited profiles. New databases
already include these columns in `sql/init.sql`.

Registration accepts `firstName` (trimmed, 1–100 characters); surname is initially
empty and color black. Older registration clients may omit the name, in which
case the email prefix is used. Login and session response shapes are unchanged.
`GET /users`, creation, editing and block/unblock responses include `firstName`,
`lastName` and `color`. User creation/editing accept these fields; omitting them
on edit preserves their current values. Surname can be empty, up to 100 characters.
Supported colors are `#000000`, `#475569`, `#476b9e`, `#357478`, `#4d7257`,
`#886827`, `#9b5365`, `#735a8e` and `#a45c40`.

Staff listings include the same profile fields. New additions and payments save
the current full name in their immutable `staffName` snapshot; old invoice
attribution is never backfilled or rewritten.

### Staff registration and approval

For existing databases, run the repeatable migration before deploying:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/staff-registration.sql
```

New staff registrations start blocked and receive no session. An administrator
approves a registration by unblocking it in Users. Existing accounts retain
their current status. Only administrators can manage staff accounts or change
roles and permissions. If an older database no longer has an `admin` role or
active administrator, the migration restores the role but does not grant it to
any account. A database administrator must bootstrap a trusted administrator as
described below.

### Bilingual catalog names

On an existing database, run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/bilingual-names.sql`
before deploying the bilingual naming API. It adds nullable Spanish-name columns to
categories, subcategories, products, menus and promotions without changing existing
names. Existing records without a Spanish value display their English name until
translated in the frontend. New and edited names require both languages.

New databases already include these columns in `sql/products.sql` and `sql/offers.sql`.
For future named catalog entities, use `name` for English and `name_es` for Spanish;
the JSON API uses `name` and `nameEs`.

### Category and subcategory images

Before deploying the image-aware catalog API on an existing database, run:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/category-images.sql
```

This repeatable migration adds nullable `image_url` columns without changing
names, category assignments or previously saved images. New databases already
include them in `sql/products.sql`.

Category and subcategory list/create/update responses include `imageUrl`.
The existing `/products/categories` and `/products/subcategories` write endpoints
accept this optional field: an absolute HTTP(S) URL without embedded credentials,
up to 2048 characters. Surrounding whitespace is trimmed. Omission preserves an
existing image on update and defaults to `null` on creation; `null` or a blank
string removes it. Invalid values return HTTP `400`.

Existing external URLs continue to work. New images can instead be uploaded to
the service, as described below.

### Product images

Before deploying on an existing database, run:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/product-images.sql
```

This repeatable migration adds a nullable image URL without changing existing
products. New databases already include it in `sql/products.sql`. Product
create, update, and read endpoints support `imageUrl` with the same validation
and omission/clearing behavior as category images.

### Database-backed catalog images

Catalog images are stored in PostgreSQL so their availability does not depend
on third-party image hosts. This increases database and backup size; restoring
the database is necessary to restore uploaded images.

Run this migration on both new and existing databases before deploying the
upload API:

```bash
psql -v ON_ERROR_STOP=1 auth_sso -f sql/catalog-image-uploads.sql
```

In the product, category, or subcategory form, choose **Upload image**. The
authenticated upload accepts a single JPEG, PNG, or WebP file up to 10 MB.
The server validates and converts it to WebP, preserving aspect ratio and
limiting the longest edge to 1600 pixels without enlarging smaller images.
Each stored image is limited to 8,000,000 bytes. Images exceeding that limit
after conversion are rejected. The shared image-content quota is 1,000,000,000
bytes, enough for at least 120 maximum-sized images plus five temporary uploads.
PostgreSQL metadata, reclaimed-image records, and backups are not included in
that quota.

When an upload needs space, the service removes the oldest uploaded images not
referenced by any product, category, or subcategory. Archived products and
shared references are included. An unsaved form's upload may also be removed;
saving it then reports an error and the image must be uploaded again. Public
URLs for removed images stop working, although browser caches may retain them.
If referenced images leave insufficient space, uploads return HTTP 507.
Cleanup, quota accounting, and insertion are transactional. Catalog writes
through this service coordinate with cleanup; do not write image URLs directly
to the database or run older service versions concurrently.

Re-run `sql/catalog-image-uploads.sql` before deploying this version. The
migration preserves existing images and fails if any exceeds 8,000,000 bytes;
resolve oversized images before retrying rather than deleting them implicitly.
The returned service URL is saved in the existing `imageUrl` field when the
form is saved. Images are publicly readable at their unguessable service URLs.
Existing external URLs are not copied or modified.
Keep the configured service origin stable: saved image URLs contain that origin.

Uploads are stored as soon as selected, even if the form is later canceled or
changed. Include `catalog_images`, `catalog_image_storage`, and
`catalog_image_reclaimed` in database backups, and monitor their size.

### Allergen catalog setup

On an existing database, run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/allergens.sql`
before using the Allergens page. This repeatable script adds the 14 categories
from [EU Regulation 1169/2011, Annex II](https://eur-lex.europa.eu/eli/reg/2011/1169/oj)
without changing any products.

Then run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/product-allergens.sql` before
deploying the updated Products API. It creates the relationship table without
assigning any allergens to existing products and can be run again.

### Menus and promotions setup

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/offers.sql` after `sql/products.sql`
and before deploying the Offers API. Rerun it on databases with existing offers
to enable minimum-product promotions without changing saved offers.

### Invoice-wide discounts setup

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/discounts.sql` after `sql/init.sql`
and before deploying the Discounts API. It creates discount definitions and their
role assignments separately from offers; it can be run again on existing databases.

### Restaurant tables setup

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/tables.sql` before using restaurant
table management. This repeatable script creates the table configuration without
modifying existing data.

Authenticated clients can use `GET /tables` to list tables, `PUT /tables` with
`{ "count": 10, "expectedCount": 0 }` to set the total (1–50), and `PUT /tables/:number` with
`{ "capacity": 4, "isOutside": false, "isAccessible": true }` to edit a table.
Numbers are consecutive from 1. Increasing the count preserves existing settings;
reducing it permanently removes tables above the new count. New tables default to
two seats, indoors, and not adapted. Capacity must be 2, 4, 6, or 8.
The resize endpoint returns `409` if `expectedCount` differs from the current
count; reload before confirming a new resize.

### Restaurant zones setup

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/zones.sql` after `sql/tables.sql`
and before deploying the Zones API. Existing installations must rerun the
migration to add base-zone support. It preserves current table assignments;
existing zones are not marked as base by default.

Authenticated clients can list zones with `GET /zones`, create them with
`POST /zones`, and edit them with `PUT /zones/:id`. The write payload is
`{ "name": "Patio", "hasOutside": true, "tableNumbers": [1, 2], "isBase": true }`.
Setting `isBase` to `true` replaces the previous base zone without changing its
table assignments. Setting it to `false` clears the designation for the zone
being edited. Omitting it leaves the designation unchanged on edit and defaults
to `false` on creation.
The list of table numbers replaces the previous assignment on edit; use `[]` for
an empty zone. Tables can belong to only one zone. Outdoor tables must be
removed from a zone before its outdoor area is disabled. Resizing the table
count removes assignments for deleted tables.

### Table ordering and payments

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering.sql` after `sql/init.sql`,
`sql/products.sql` and `sql/tables.sql` on both new and existing databases.
The repeatable script only creates ordering tables and indexes; it does not
modify existing catalog, user or table data.
Then run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering-close.sql`.
This repeatable upgrade relaxes only the paid/closed timestamp constraint, so a
table can close without pretending a payment was received. Apply it to existing
installations before deploying the close endpoint; no stored invoices are rewritten.
Then run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/ordering-item-adjustments.sql`
before deploying quantity reductions. This repeatable migration preserves existing
order lines and records who removed each unit, including fully removed lines.

For customer ordering, first run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/customer-accounts.sql`,
then run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/customer-visits.sql`.
Configure `GOOGLE_CLIENT_ID` with the Google OAuth web client ID; use the same
ID as the frontend and register the frontend origin with Google.
Set `CUSTOMER_VISIT_SECRET` to a separate, persistent random secret of at least
32 bytes, for example one generated with `openssl rand -hex 32`. Keep it out of
source control. Changing it prevents active PINs from being verified; staff must
reset them. Reapplying the migration upgrades existing customer visits: old
visit codes and device access stop working after the upgrade, and customers
must sign in and enter the current table PIN again.

The permanent table QR opens the public menu. To access a table and order,
customers sign in with Google using a separate customer account. The first customer chooses a
six-digit PIN to open the table and shares it with the other guests. Staff
cannot view the PIN; on request, they can reset it, signing out all customers.
The next customer must choose a different PIN. Closing the table clears the PIN
and invalidates customer access. Customers can request items and view the
table's order and payment totals after entering the PIN. Staff must verify that
the guest is at the table and approve each request before it becomes an order
item. Product and restaurant reviews require an approved request from the same
browser; staff can view recent reviews in the ordering screen.

Staff can block and unblock customer accounts from the customer requests panel;
blocking prevents table access and new requests, but does not automatically
change requests already awaiting a decision. A browser can join only one open
table and can submit at most 10 item requests in five minutes. These limits
use a browser identifier, so clearing storage or changing browsers bypasses
them. Google sign-in does not guarantee phone verification or physical presence.
The QR link does not prove physical presence. PINs and browser access can still
be shared during an active visit. A signed-out browser retains its review eligibility
after signing back into the same customer account and entering the new PIN. Equal-split
payments cannot necessarily be attributed to individual items.

All `/ordering` endpoints require the existing authenticated session:

| Endpoint                                             | Purpose                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /ordering/staff`                                | Active staff choices (`id`, `email`)                                  |
| `GET /ordering/sessions`                             | Open tables, order additions, payments and balances                   |
| `GET /ordering/events`                               | Server-sent notifications when active orders change                   |
| `POST /ordering/tables/:number/items`                | Add a product and snapshot its current name and price                 |
| `POST /ordering/tables/:number/items/:id/decrease`   | Remove one unpaid unit from an order line                             |
| `POST /ordering/tables/:number/payments`             | Record a payment; close automatically when the balance reaches zero   |
| `POST /ordering/tables/:number/close`                | Close an order and save its invoice without recording a payment       |
| `GET /ordering/invoices`                             | Latest 50 closed sessions; use `?before=<last-id>` for older invoices |
| `GET /ordering/invoices/:id`                         | A complete historical receipt                                         |
| `POST /ordering/tables/:number/visit/reset`          | Reset the customer PIN and revoke visit access                        |
| `GET /ordering/customer-requests`                    | List pending requests across tables                                   |
| `GET /ordering/tables/:number/requests`              | List pending requests for one table                                   |
| `POST /ordering/tables/:number/requests/:id/approve` | Approve a request and add it to the order                             |
| `POST /ordering/tables/:number/requests/:id/reject`  | Reject a request                                                      |
| `GET /ordering/customer-reviews`                     | List recent customer reviews                                          |
| `GET /ordering/customers`                            | List customer accounts                                                |
| `PUT /ordering/customers/:id/block`                  | Block a customer account                                              |
| `DELETE /ordering/customers/:id/block`               | Unblock a customer account                                            |

Customer endpoints are separate from staff authentication. Table routes require
a customer session; all except `/access` also require a table access token.

| Endpoint                                           | Purpose                                                 |
| -------------------------------------------------- | ------------------------------------------------------- |
| `GET /customer/menu`                               | Public product menu                                     |
| `POST /customer/auth/google`                       | Verify a Google credential and start a customer session |
| `GET /customer/auth/me`                            | Read the current customer session                       |
| `POST /customer/auth/logout`                       | End the current customer session                        |
| `POST /customer/tables/:number/access`             | Enter or set a PIN and obtain table access              |
| `GET /customer/tables/:number/session`             | View the table order and totals                         |
| `GET /customer/tables/:number/requests`            | View the table's requests                               |
| `POST /customer/tables/:number/requests`           | Request an item for staff approval                      |
| `GET /customer/tables/:number/reviews/eligibility` | Check review eligibility                                |
| `POST /customer/tables/:number/reviews`            | Submit a product or restaurant review                   |

Item additions accept `{ "staffId": 2, "productId": 1, "quantity": 1,
"sessionId": null, "version": 0 }` for an empty table. The first addition opens
the table. Subsequent additions and payments must send the returned session ID
and version. A stale request returns `409` without changing the order; reload
and review it before retrying. Concurrent additions, payments and closure lock the same table.
Tables with open orders cannot be removed by reducing the configured table count.

Quantity reductions accept `{ "staffId": 2, "sessionId": 1, "version": 1 }`.
They preserve the original line and record each reduction with staff and
authenticated-user attribution. A line disappears from receipts when its
quantity reaches zero. Reductions cannot remove paid units or lower the total
below payments already recorded; they reset any pending equal-split plan.

Closure accepts `{ "staffId": 2, "sessionId": 1, "version": 1 }` and returns
the closed session with HTTP `200`. The staff member must be active and the
session/version current; an empty or already-closed table returns `409`.
It sets the closing timestamp, increments the version and releases the active
table reference. It does not create payments, change the paid timestamp or erase
an outstanding balance. The resulting invoice remains readable after catalog,
table or staff deletion. A new order on the same table starts a new session.

Payments accept `staffId`, `sessionId`, `version`, `method` (`cash`, `card`, `other`)
and `mode`:

- `full`: pay the entire remaining balance.
- `equal`: send `people` (2–100) for the first share, then omit it for each
  subsequent share. Integer-cent remainders go to the first shares, so the sum
  always matches the bill. Each share must be at least one cent.
- `items`: send `items: [{ "itemId": 1, "quantity": 1 }]` to pay selected
  quantities, never more than their unpaid quantity.

Equal and itemized splits cannot be mixed within one session; either can be
finished by paying the full remaining balance. Adding another round after a
partial payment is allowed and resets an equal-split plan for the new balance
without losing previous payments. Payment methods record a settlement only;
this is not a card-processor integration. Catalog prices are used as-is;
offers and invoice-wide discounts are not automatically applied.

Each addition and payment stores both the selected staff identity and the
authenticated account ID. Staff selection is attribution, not a second login
or proof of identity. The session snapshots table number/name, product names in
both languages, unit prices, quantities, staff names and timestamps. Historical
records have no foreign keys to products or staff. The only table-configuration
reference protects an active order and is cleared on closure, so closed receipts
remain readable after a product, staff member or restaurant table is deleted.
Opening, payment and closing timestamps include timezone information.

### Zone-map storage

Run `psql -v ON_ERROR_STOP=1 auth_sso -f sql/zone-maps.sql` after `sql/zones.sql`
before using the Zone maps page. This repeatable migration creates a separate
layout table without modifying existing zones, tables, or assignments.

Authenticated clients use `GET /zones/:id/map` and `PUT /zones/:id/map`.
An empty layout is `{ "version": 0, "items": [] }`. PUT accepts that shape;
each successful save increments `version`. Send the loaded version to avoid
overwriting another edit (`409` means reload).

Items contain a unique `id`, `kind` (`table`, `bar`, or `wall`), integer `x`,
`y`, `width`, and `height`. Table items also contain `tableNumber`, unique within
the map and assigned to that zone. Coordinates must fit that zone's canvas.
Optional `width` and `height` must be supplied together as integers from 320 to 10000. The default is 2000 x 1400; non-default dimensions are returned by GET
and PUT. Omitting dimensions on PUT preserves the existing map size, supporting
older clients. Resizing never moves items; sizes that clip items return `400`
without changing the layout or version.
Tables and bars are at least 72 x 72; wall dimensions are at least 12.
Maps contain at most 150 items, and tables must not overlap each other.
Map saves use the table-edit lock order to validate membership consistently.
GET omits tables no longer assigned to the zone, preserving other layout items.
The map-size settings require reapplying `sql/zone-maps.sql`, which safely adds
dimension columns to existing layouts. Deploy the frontend and service together.

## API Endpoints

- `POST /auth/register` - Register new user
- `POST /auth/login` - Login user
- `GET /auth/me` - Get current user (requires valid JWT cookie)
- `POST /auth/logout` - Logout user

### Roles and permissions

Each user has exactly one role. Registration always assigns the seeded `user` role,
which has no permissions; request bodies cannot select a role. The seeded `admin` role
has every seeded permission: `read`, `create`, `edit` and `delete` for `products`,
`categories`, `roles` and `users` (for example `products:read`). They are seed data
only; no endpoint checks them.

To bootstrap administration (the first admin; later changes go through `PUT /users/:id`), a database administrator must assign the `admin` role to
a trusted registered account using a controlled database connection. For example:

```sql
UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'admin'), blocked_at = NULL
WHERE email = 'trusted-admin@example.com';
```

The following endpoints require a valid JWT cookie. Only administrators may
manage users or modify roles and permissions. Any active staff member can read
roles and permissions.

- `POST /permissions` - Create a permission with `{ "name": "products:read" }`; returns `{ id, name }`.
- `GET /permissions` - List permissions as `{ id, name }` objects.
- `POST /roles` - Create a role with `{ "name": "reader", "permissionIds": [2, 3] }`.
  The IDs must exist and be distinct; an empty array creates a role without permissions.
  Returns `{ id, name, permissions }`, where `permissions` contains `{ id, name }` objects.
- `GET /roles` - List roles and their permissions.
- `PUT /permissions/:id` - Rename a permission with `{ "name": "products:edit" }`.
- `DELETE /permissions/:id` - Delete a permission that no role uses (`204`).
- `PUT /roles/:id` - Replace a role's name and permissions with `{ "name", "permissionIds" }`.
- `DELETE /roles/:id` - Delete a role that no user has (`204`).
- `GET /users` - List users as `{ id, email, created_at, role: { id, name } }`.
- `POST /users` - Create a user with `{ "email", "password", "roleId" }` (password 8 to 72 characters).
- `PUT /users/:id` - Update a user with `{ "email", "roleId", "password" }`; omit `password` to keep the current one.
- `PUT /users/:id/block` - Block a user: closes their open sessions immediately and rejects their token and login (`403 Account blocked`). You cannot block yourself (`409`).
- `DELETE /users/:id/block` - Unblock a user.
- `GET /auth/events` - Server-sent events stream for the signed-in user. The server sends `event: blocked` and closes the stream when an administrator blocks the account; the frontend then signs the user out.

Every authenticated request checks the database, so a blocked or deleted user's token stops
working at once (`401`) even though the JWT itself has not expired. Databases created before
this feature need `sql/users-blocked.sql` (adds `users.blocked_at`).

#### Session events (SSE)

Authenticated clients receive instant sign-out notifications over Server-Sent Events (`GET /auth/events`) instead of waiting for the next API request to fail with `401`.

1. The client opens `GET /auth/events` with its `token` cookie (`authenticateToken`).
2. The server responds with `Content-Type: text/event-stream`, flushes `: connected`, and registers the stream in memory (`src/utils/sessions.js`), sending `: ping` every 25 seconds.
3. When an administrator calls `PUT /users/:id/block`, the service writes `event: blocked` with `data: {}` to every open stream for that user and closes them.

| Requirement     | Detail                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Authentication  | Valid `token` cookie (`httpOnly`, `SameSite=Lax`); unauthenticated or blocked users receive `401`.                             |
| Reverse proxies | Must not buffer or close idle SSE streams (`X-Accel-Buffering: no` is set on the response).                                    |
| Scaling         | Open streams remain in memory per instance. Set `REDIS_URL` on every instance to distribute notifications using Redis Pub/Sub. |

Ordering uses `GET /ordering/events` with the same authentication and heartbeat.
After a committed order addition, reduction, payment or closure, the service
sends `ordering-changed`; clients reload active sessions on each event and
reconnection. Without `REDIS_URL`, notifications are local to one service instance.
When Redis is configured, the service waits for its publisher and subscriber before
listening. After Node-Redis restores a disconnected subscriber's subscriptions,
the instance sends a local `ordering-changed` notification so its SSE clients
reload current state. This recovery notification is not republished to Redis.
The frontend also refreshes orders every 30 seconds while SSE is connected,
or every five seconds while disconnected, and revalidates staff sessions every
60 seconds. These intervals apply to enabled queries in visible pages; browser
scheduling and network availability can delay them.

Redis Pub/Sub is best effort: notifications can be missed during a
disconnect or after a database commit if publishing fails. Failures are logged;
local notifications still work, and blocked users are rejected on their next API
request, including periodic session revalidation. Recovery and refreshes reconcile
current state; they do not replay events or provide durable delivery guarantees.
Protect Redis with appropriate network access, credentials, and TLS.
Instances sharing the `store:session-events` channel must belong to the same
deployment; Redis Pub/Sub channels are not isolated by database number.

#### Public connection status

`GET /health/status` reports the service, database, and Redis as `up` or `down`;
Redis is `not-configured` when `REDIS_URL` is absent. The database check runs
`SELECT 1` using a separate, time-limited connection with the same database
settings; it does not verify schema, migrations, or application pool capacity.
Redis is checked with a Pub/Sub round trip on the session-events channel.
Results are shared for five seconds to limit repeated probes, and responses are
not cached by browsers. The existing `GET /health` remains a service-only
liveness check.

Protection (returns `409`): the `user` and `admin` roles cannot be renamed or
deleted, and the last active administrator cannot be blocked or demoted.
Unknown IDs return `404`.

Duplicate names return `409`; invalid input or nonexistent permission or role IDs return `400`.
An unauthenticated request returns `401`. Look up permission IDs before assigning them.

### Products (all require a valid JWT cookie)

- `POST /products` - Create a product. JSON body: `name`, `nameEs`, `sku` (unique), `categoryId`, `price` (max 2 decimals), optional `subcategoryId` and `description`. Both names are required. IDs must be positive integers, and the subcategory must belong to the category. Returns `400` for invalid references and `409` if the SKU exists.
- `PUT /products/:id` - Replace a product's editable fields using the same body and validation as creation. Returns the updated product, preserving its ID and creation date. Returns `400` for invalid input or references, `404` if missing, and `409` if another product uses the SKU. Omitted optional fields reset to their creation defaults; send the complete form to retain them.
- `POST /products/:id/archive` - Archive a product without deleting its data. Returns `204`, including when already archived, `400` for an invalid ID, or `404` if missing. Archived products are excluded from listings and totals; fetching or editing one returns `404`. Their SKUs remain reserved. There is no restore endpoint yet.
- `GET /products` - List products. Response: `{ data, total, page, pageSize }`. Query params (all optional):
  - `search` - case-insensitive match on name, SKU or description
  - `category` - exact category ID
  - `subcategory` - exact subcategory ID
  - `minPrice`, `maxPrice` - price range (inclusive)
  - `sortBy` - `id`, `name`, `sku`, `category`, `subcategory`, `price` or `created_at` (default `created_at`)
  - `sortOrder` - `asc` or `desc` (default `desc`)
  - `page` (default `1`), `pageSize` (default `10`, max `100`)
- Product lists are not paged in the frontend. The frontend requests all matching
  API pages for the product table and full-result export.
- Products include `nameEs`, `categoryId`, `categoryName`, `categoryNameEs`, `subcategoryId`, `subcategoryName` and `subcategoryNameEs`; Spanish names may be `null` on records created before bilingual naming was introduced, and subcategory fields may be `null`.
- Product responses also include `allergenIds`. On create or edit, send an array of
  IDs from `GET /allergens`. On edit, `[]` clears the assignments; omitting the
  field preserves them. Invalid IDs reject the entire save.
- `GET /products/categories` - List `{ id, name, nameEs }` categories, including those without products.
- `POST /products/categories` - Create a category with `{ "name": "Kitchen", "nameEs": "Cocina" }`.
- `PUT /products/categories/:id` - Replace both category names.
- `GET /products/subcategories` - List `{ id, name, nameEs, categoryId }` subcategories, optionally limited by `?category=<id>`.
- `POST /products/subcategories` - Create a subcategory with `{ "name": "Mugs", "nameEs": "Tazas", "categoryId": 1 }`.
- `PUT /products/subcategories/:id` - Replace both subcategory names.
- Creating duplicate category names, or duplicate subcategory names within the same category, returns `409`. A nonexistent parent category returns `400`.
- `GET /products/:id` - Get a product by id (`404` if missing)

### Allergens

- `GET /allergens` - Requires a valid JWT cookie. Returns the read-only catalog as
  an array of `{ id, code, name, nameEs }` in Annex II order. It does not report
  allergens for individual products.

### Menus and promotions

All offer endpoints require a valid session cookie. `GET /offers` lists saved
configurations. Use `POST /offers` to create one or `PUT /offers/:id` to replace it.
Send `{ name, nameEs, kind, amount, productIds }`. Both names are required. A `menu` stores a fixed total price in
euros; a `promotion` stores a percentage greater than 0 and no greater than 100.
Both accept up to two decimals. A bundle contains each of its selected products
once. Only active products can be saved in an offer.

For a promotion that qualifies with any subset of the eligible products, include
`minimumDistinctProducts` (1 to the number of eligible product IDs). For example,
six eligible coffees and a minimum of four require four different coffees from
that list; multiple units of the same coffee count as one. Omit the field or send
`null` for a fixed bundle. This is configuration only; it does not apply
discounts to table orders.

### Invoice-wide discounts

Discounts are separate from offers and do not have product IDs. All endpoints
require a valid session cookie. `GET /discounts` lists definitions; use `POST
/discounts` to create one or `PUT /discounts/:id` to replace it. Send
`{ name, nameEs, kind, amount, roleIds }`. Both names are required, and `roleIds`
must contain at least one distinct existing role ID. `kind` is `percentage`
(greater than 0 and no greater than 100) or `fixed_amount` (in euros, greater than
0); both amounts accept up to two decimals.

These definitions are invoice-wide, independent of the products on an invoice.
The service provides invoice endpoints but no discount-redemption endpoint, so it
stores the discount and eligible roles without applying them to an invoice.
Deleting a role removes its discount assignment; discounts must keep at least one
eligible role when created or updated.

## Streaming Excel exports

`POST /exports/xlsx` requires the existing JWT session cookie and an uncompressed
UTF-8 `application/json` body. Send header labels separately from the data rows:

```json
{
  "headers": ["Product", "Price"],
  "rows": [
    ["Blue mug", 12.5],
    ["Plate", null]
  ]
}
```

The object must contain exactly `headers` followed by `rows`, in that order:
headers must be available before rows can stream. Header labels must be strings;
`rows` is an array of cell arrays. An empty `rows` array exports just the header.
The header has a slate background, and data rows alternate white and pale slate.
The current writer supports fills and number formats, but not bold fonts, column
widths or frozen headers. This is a styled worksheet, not an Excel structured
table with filter controls.

The original top-level array format remains supported, with alternating data-row
colors but no inferred header. For example, `[["Blue mug", 12.5, true]]` exports
one data row.

The response is an XLSX attachment with one worksheet. The frontend can choose its
download name using `?filename=products.xlsx` (URL-encode the value); it defaults
to `export.xlsx`, and `.xlsx` is appended if missing. The name is limited to 200
UTF-8 bytes before appending the extension; empty names, paths, control characters,
`.` and `..` are rejected with `400`. Unicode names are safely encoded in
`Content-Disposition`, which is exposed to cross-origin clients.

Strings, finite numbers, booleans and `null` are supported; `null` leaves a blank
cell without shifting the following columns. Strings starting with `=` remain
literal text, not formulas. Number formats are not inferred from cell values.

```bash
curl --fail --remove-on-error \
  --cookie 'token=YOUR_SESSION_TOKEN' \
  --header 'Content-Type: application/json' \
  --request POST --upload-file cells.json \
  --output export.xlsx \
  'http://localhost:3000/exports/xlsx?filename=products.xlsx'
```

The upload file is read incrementally. JSON parsing, XLSX generation and the HTTP
download all stream with backpressure; no complete request/workbook is buffered
and no temporary export file is created. This route runs **before** the ordinary
JSON body parser. `xlsx-stream-writer` 1.3.2 uses a pull-based writer with inline
strings, avoiding a shared-string table that grows with the export; `stream-json`
3.9.0 parses bounded tokens. The XLSX writer requires Node 20.19 or newer.

Clients must consume the response while uploading large requests, as curl and
Node's HTTP client can do. A client that waits for the entire upload before
reading the response can stall when backpressure reaches it; browser `fetch`
streaming uploads are half-duplex and are not suitable for this simultaneous flow.
Reverse proxies must also allow streaming uploads/responses instead of buffering
them. Keep proxy body-size/time limits appropriate for the intended export size.

Limits: 1,048,576 rows (including the header), 16,384 cells per row, 32,767 characters per string, and
4,194,304 characters of cell content per row. Objects, nested cell arrays,
non-finite numbers and text invalid in Excel XML are rejected. An empty array
produces an empty worksheet. All input is streamed, but each individual row is
assembled within these bounds.

Invalid input detected before download starts returns JSON (`400`), size limits
return `413`, unsupported content types/encodings return `415`, and missing or
expired sessions return `401`. The first row is validated before starting the
download. Once XLSX bytes have been sent, late invalid JSON or generation failures
**abort the download** instead of appending JSON or returning a misleading valid
file. Clients must discard incomplete downloads. Disconnecting cancels parsing and
generation.

## Tests

```bash
npm test
```

Schema tests use an isolated in-memory PostgreSQL engine; they do not connect to
the configured database.
