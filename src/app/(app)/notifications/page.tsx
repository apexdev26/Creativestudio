import { getPageContext } from "@/server/auth/page";
import { getNotificationPrefs, listNotifications } from "@/server/modules/notifications/service";
import { PageHeader } from "@/components/ui/primitives";
import { NotificationList } from "@/components/notifications/notification-list";
import { EmailPreference } from "@/components/notifications/email-preference";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const page = await getPageContext();
  const [items, prefs] = await Promise.all([listNotifications(page.ctx, { limit: 100 }), getNotificationPrefs(page.ctx)]);
  return (
    <div className="max-w-3xl">
      <PageHeader title="Notifications" description="Assignments, approval decisions, revisions and generation results." />
      <EmailPreference initial={prefs.emailNotifications} available={prefs.emailAvailable} />
      <NotificationList
        items={items.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }))}
      />
    </div>
  );
}
