import type { ReactNode } from "react";
import { COMPOSIO_CONTACTS, type HelpContact } from "@/lib/guide/composio-contacts";
import { ContactKindIcon } from "@/components/ContactIcons";

/** One group of contacts: a company and the channels it offers, as a grid of tiles (icon and kind, then the link).
 * What each contact is for (useFor) is not shown here; the agent prompt still carries it. */
function ContactGroup({ title, icon, contacts, empty }: { title: string; icon: ReactNode; contacts: HelpContact[]; empty: string }) {
  return (
    <div className="contacts-group">
      <h3 className="contacts-title">
        {icon}
        {title}
      </h3>
      {contacts.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="contacts-tiles">
          {contacts.map((c, i) => (
            <li key={i}>
              <span className="label contacts-kind">
                <ContactKindIcon kind={c.kind} />
                {c.kind}
              </span>
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.name}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Who to contact when you are stuck": the provider's channels, then Composio's. */
/** composioShown: false when Composio cannot connect the provider in any way; then Composio's contacts are left out. */
export function HelpContacts({ providerName, providerLogo, providerContacts, composioToolkitUrl, composioShown = true }: { providerName: string; providerLogo: ReactNode; providerContacts: HelpContact[] | null; composioToolkitUrl: string | null; composioShown?: boolean }) {
  const composio = composioToolkitUrl
    ? [
        {
          kind: "Docs",
          name: `Composio's ${providerName} page`,
          url: composioToolkitUrl,
          useFor: `What Composio supports for ${providerName}: auth types, scopes and tools.`,
          source: composioToolkitUrl,
        },
        ...COMPOSIO_CONTACTS,
      ]
    : COMPOSIO_CONTACTS;
  return (
    <>
      <h2 id="contacts">Who to contact when you are stuck</h2>
      <ContactGroup
        title={providerName}
        icon={providerLogo}
        contacts={providerContacts ?? []}
        empty={
          providerContacts === null
            ? `This guide was made before contacts were collected. Look for a developer support or community page in ${providerName}'s developer docs.`
            : `No developer contact for ${providerName} was found.`
        }
      />
      {composioShown && (
      <ContactGroup
        title="Composio"
        // eslint-disable-next-line @next/next/no-img-element
        icon={<img src="/composio-icon.svg" alt="" width={18} height={18} />}
        contacts={composio}
        empty=""
      />
      )}
    </>
  );
}
