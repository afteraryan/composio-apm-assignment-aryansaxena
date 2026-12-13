---
canonical_url: "https://docs.composio.dev/toolkits/gmail"
markdown_url: "https://docs.composio.dev/toolkits/gmail.md"
product: "platform"
version: null
last_updated: null
---

# Gmail

Gmail is Google’s email service, featuring spam protection, search functions, and seamless integration with other G Suite apps for productivity

- **Category:** email
- **Auth:** OAUTH2, S2S_OAUTH2
- **Composio-managed OAuth available?** Yes
- **Tools:** 63
- **Triggers:** 2
- **Slug:** `GMAIL`
- **Version:** 20261208_00


5. Under **Data Access**, click **Add or remove scopes** and add the scopes your auth config will request (see **Scopes** below). Paste any scope missing from the list under **Manually add scopes** and click **Add to table**. Click **Update**, then **Save**.

   ![Data Access scope picker with the gmail.readonly scope selected](/images/toolkits/gmail/data-access-scopes.webp)

6. Under **Clients**, click **Create client**. Set **Application type** to **Web application**, name the client, and add this URI under **Authorized redirect URIs**:

   ```
   https://backend.composio.dev/api/v1/auth-apps/add
   ```

   It must exactly match the `oauth_redirect_uri` field of your Composio auth config.

