import {
  Bell,
  BookOpen,
  Building2,
  CircleHelp,
  Clock,
  Factory,
  FileText,
  House,
  LayoutDashboard,
  MessageSquare,
  Package,
  Quote,
  Scale,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  SquareCheck,
  Star,
  Tags,
  Ticket,
  Truck,
  User,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { NavIcon } from "./nav-config";

const ICONS: Record<NavIcon, LucideIcon> = {
  home: House,
  search: Search,
  "file-text": FileText,
  package: Package,
  user: User,
  layout: LayoutDashboard,
  message: MessageSquare,
  building: Building2,
  shield: ShieldCheck,
  "check-square": SquareCheck,
  tags: Tags,
  users: Users,
  truck: Truck,
  wallet: Wallet,
  scale: Scale,
  scroll: ScrollText,
  settings: Settings,
  help: CircleHelp,
  bell: Bell,
  star: Star,
  clock: Clock,
  book: BookOpen,
  ticket: Ticket,
  quote: Quote,
  factory: Factory,
};

/** Decorative nav icon (the link text or aria-label carries the name). */
export function NavIconGlyph({ name, size = 20 }: { name: NavIcon; size?: number }) {
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" size={size} strokeWidth={1.75} />;
}
