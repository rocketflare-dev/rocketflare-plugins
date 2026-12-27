# The Entra app: Azure CLI, permissions and errors

Every block looks the app up by name, because shell variables do not last between commands. Never print a
secret.

## 1. Sign in

```bash
az login --allow-no-subscriptions --tenant <tenant-id-or-primary-domain>
az account show --query "{tenant:tenantId, user:user.name}" -o table
```

Add `--use-device-code` on a machine with no browser.

## 2. Create the app

```bash
APP_NAME="<the app's name>"   # people read it on Microsoft's own page
APP_ID=$(az ad app list --filter "displayName eq '$APP_NAME'" --query "[0].appId" -o tsv)
[ -n "$APP_ID" ] || APP_ID=$(az ad app create --display-name "$APP_NAME" \
  --sign-in-audience AzureADandPersonalMicrosoftAccount --requested-access-token-version 2 \
  --web-redirect-uris "<APP_URL>/api/integrations/callback" --query appId -o tsv)
az ad app update --id "$APP_ID" --set groupMembershipClaims=DirectoryRole   # directory sync only
echo "$APP_ID"   # not a secret
```

- `AzureADMultipleOrgs` instead leaves personal accounts out. A single-tenant app does not work.
- `az ad app update --web-redirect-uris` replaces the whole list: pass every address.
- With personal accounts Microsoft allows an app **two client secrets**. For more than two environments,
  or to rotate without a gap, register one app per environment.

## 3. Permissions

```bash
GRAPH=00000003-0000-0000-c000-000000000000
add() {  # add <Scope|Role> <name>
  LIST=$([ "$1" = Role ] && echo appRoles || echo oauth2PermissionScopes)
  ID=$(az ad sp show --id $GRAPH --query "$LIST[?value=='$2'].id | [0]" -o tsv)
  az ad app permission add --id "$APP_ID" --api $GRAPH --api-permissions "$ID=$1"
}
for p in openid email offline_access User.Read Calendars.ReadWrite Mail.ReadWrite Mail.Send Files.Read; do add Scope $p; done
for p in User.Read.All Group.Read.All Calendars.Read; do add Role $p; done
az ad app permission list --id "$APP_ID" -o table
```

Leave out the products and the sync you will not use. Do not run the `admin-consent` command `az` then
suggests: each person, and for the sync an administrator, approves when they connect.

## 4. The client secret, stored without printing it

`--append` matters: without it every existing secret on the app is deleted. From the repository root:

```bash
SECRET=$(az ad app credential reset --id "$APP_ID" --append \
  --display-name "local $(date +%F)" --years 1 --query password -o tsv)
[ -n "$SECRET" ] || { echo "no secret returned"; exit 1; }
M365_CLIENT_ID="$APP_ID" M365_CLIENT_SECRET="$SECRET" node -e '
const fs = require("fs"), p = "apps/web/.dev.vars"
let s = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : ""
for (const k of ["M365_CLIENT_ID", "M365_CLIENT_SECRET"]) {
  const line = `${k}=${process.env[k]}`, re = new RegExp(`^${k}=.*$`, "m")
  s = re.test(s) ? s.replace(re, () => line) : (s && !s.endsWith("\n") ? s + "\n" : s) + line + "\n"
}
fs.writeFileSync(p, s, { mode: 0o600 })
console.log("wrote both to " + p)'
unset SECRET
```

Deployed, the person puts both in `apps/web/.provision.env` and runs `pnpm provision secrets <env>`.

To rotate: this step again, check Test connection, then delete the old one with
`az ad app credential delete --id "$APP_ID" --key-id <old keyId>`. See when each ends:

```bash
az ad app credential list --id "$APP_ID" --query "[].{name:displayName, expires:endDateTime, keyId:keyId}" -o table
```

## Publisher verification (before offering this to other organisations)

The person does this. Until it is done, Microsoft shows people "unverified" when they sign in, and an
organisation may refuse to let its people approve the app themselves. Requirements:

- A **Microsoft AI Cloud Partner Program** account (its partner global account, not a location
  ID) that has completed verification. Free; no licence.
- The app registered with a work or school account, in a tenant associated with that partner
  account, with a **publisher domain** set that is not `*.onmicrosoft.com`.
- The partner account's verification email domain matches the publisher domain or a DNS-verified
  custom domain in the tenant.
- The person doing it: Application Administrator or Cloud Application Administrator in Entra, and
  Partner Admin or Account Admin in Partner Center, signed in with MFA.
- Then: App registrations → the app → **Branding & properties** (check the publisher domain is
  set) → **Add Partner ID to verify publisher** → the Partner One ID → **Verify and save**; the blue
  badge appears beside the publisher name. Full steps:
  <https://learn.microsoft.com/en-us/entra/identity-platform/mark-app-as-publisher-verified>.

## Scoping calendar access to some mailboxes (advanced, customer-side)

`Calendars.Read` as an application permission covers every mailbox in the tenant. The plugin only
reads members' calendars, but an organisation that wants Microsoft to *enforce* a smaller set uses
**RBAC for Applications** in Exchange Online (it replaces Application Access Policies): an Exchange
admin creates a service-principal pointer (`New-ServicePrincipal`), a scope (`New-ManagementScope`
or an administrative unit), and assigns the role **`Application Calendars.Read`** with
`New-ManagementRoleAssignment … -CustomResourceScope …`; `Test-ServicePrincipalAuthorization`
checks it. Two traps: permissions are a **union** — the tenant-wide `Calendars.Read` consented in
Entra must then be **removed**, or the scope does nothing; and reconnecting the directory sync
adds it back. Changes take 30 minutes to 2 hours to apply. Mailboxes outside the scope
then fail on their own cursor while the rest sync. This combination is not exercised by the
plugin's tests — treat it as a customer-run configuration and verify with `Test-ServicePrincipalAuthorization`.

## "The service has not given this app the permissions it needs"

The directory sync says it after Microsoft's approval page went through. The registration lacks the
**Application** permissions of step 3 (the Delegated ones of the same name do not count), or the groups
claim of step 2, or whoever signed in is not a Global or Privileged Role Administrator. Put it right, then
connect again.

## AADSTS codes

| Code | Meaning (Microsoft's name) | Who fixes | Fix |
|---|---|---|---|
| AADSTS50011 | InvalidReplyTo — redirect URI not registered | Operator (or BYO admin) | Add exactly `<APP_URL>/api/integrations/callback`; check `APP_URL` for the environment, scheme, host and case |
| AADSTS65004 | UserDeclinedConsent | Customer admin | Accept on the consent screen |
| AADSTS90094 / AADSTS65001 | The organisation wants an administrator's approval | Their Microsoft administrator | For somebody's own account: approve the app under Enterprise apps → the app → Permissions. For the directory sync: connect as a Global or Privileged Role Administrator |
| AADSTS700016 | App not found in the directory/tenant | Customer admin or operator | Consent was removed (enterprise app deleted) → reconnect; or the client id is wrong (BYO typo, or a single-tenant app) |
| AADSTS7000229 | Client app is missing a service principal in the tenant (from Microsoft Q&A; not in the official table) | Customer admin | Consent never completed or the enterprise app was deleted → reconnect the directory sync |
| AADSTS7000215 | Invalid client secret | Operator (or BYO admin) | Often the **Secret ID** pasted instead of the **Value**, or the secret was deleted by a `credential reset` without `--append` → new secret (step 4) |
| AADSTS7000222 | Client secret expired | Operator (or BYO admin) | Rotate (step 4) |
| AADSTS7000112 | Application is disabled | Customer admin | Re-enable the enterprise app in Entra |
| AADSTS90002 | Tenant not found | — | The tenant was deleted, or it is in a national cloud (not supported) |
| AADSTS500011 | Resource service principal not found in the tenant | Customer admin | Reconnect the directory sync; if it persists, capture the full message |
| AADSTS50194 / AADSTS650059 | App is not multi-tenant (`AzureADMyOrg`) | Operator (or BYO admin) | Set the account type as in step 2 |
| AADSTS90099 | App not authorised in the tenant for a partner (GDAP) delegated admin | Customer admin | Sign in with an account that belongs to the customer tenant itself |
| AADSTS50020 / AADSTS500208 | The signed-in account is not from that tenant / a personal account | Customer admin | For somebody's own account: the app does not take personal accounts, step 2. For the directory sync: a work account of that tenant |
| AADSTS53003 | Blocked by Conditional Access | Customer admin | Their Conditional Access policy blocks the sign-in; their admin adjusts it |

Any other: `https://login.microsoftonline.com/error?code=<number>`.
