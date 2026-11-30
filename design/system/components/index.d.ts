import type * as React from 'react';

export type IconName = 'layout-grid' | 'package' | 'file-text' | 'shopping-cart' | 'shield-check' | 'chart-no-axes-column' | 'building-2' | 'wallet' | 'settings' | 'circle-help' | 'search' | 'bell' | 'user' | 'users' | 'globe' | 'download' | 'truck' | 'message-square' | 'trending-up' | 'trending-down' | 'circle-check-big' | 'circle-x' | 'circle-alert' | 'ellipsis-vertical' | 'filter' | 'external-link' | 'star' | 'arrow-right' | 'chevron-down' | 'chevron-right' | 'chevron-left' | 'plus' | 'send' | 'map-pin' | 'clock' | 'paperclip' | 'calendar' | 'check' | 'x' | 'info' | 'zap' | 'layers';

export interface IconProps { name: IconName; size?: number; strokeWidth?: number; label?: string; className?: string }
export declare function Icon(props: IconProps): React.ReactElement;

export interface LogoProps { inverse?: boolean; markOnly?: boolean; size?: number }
export declare function Logo(props: LogoProps): React.ReactElement;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline-brand' | 'dark' | 'on-night' | 'ghost' | 'link';
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName; iconRight?: IconName; block?: boolean;
}
export declare function Button(props: ButtonProps): React.ReactElement;

export interface BadgeProps { tone?: 'high' | 'neutral' | 'success' | 'warning' | 'closed' | 'new' | 'info' | 'caution' | 'resolved' | 'brand'; icon?: IconName; dot?: boolean; children?: React.ReactNode }
export declare function Badge(props: BadgeProps): React.ReactElement;

export interface ChipProps { variant?: 'tint' | 'surface' | 'filled' | 'tag'; icon?: IconName; onRemove?: () => void; children?: React.ReactNode }
export declare function Chip(props: ChipProps): React.ReactElement;

export interface TabItem { value: string; label: React.ReactNode; icon?: IconName }
export interface TabsProps { items: TabItem[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; variant?: 'segmented' | 'underline' }
export declare function Tabs(props: TabsProps): React.ReactElement;

export interface ToggleGroupProps { items: { value: string; label: React.ReactNode }[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; label?: string }
export declare function ToggleGroup(props: ToggleGroupProps): React.ReactElement;

export interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'prefix'> { label?: string; hint?: string; error?: boolean; icon?: IconName; prefix?: React.ReactNode; variant?: 'default' | 'search'; multiline?: boolean; rows?: number }
export declare function TextField(props: TextFieldProps): React.ReactElement;

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> { label?: string; hint?: string; options: (string | { value: string; label: string })[] }
export declare function Select(props: SelectProps): React.ReactElement;

export interface CheckboxProps extends React.InputHTMLAttributes<HTMLInputElement> { label: React.ReactNode; count?: number; icon?: IconName }
export declare function Checkbox(props: CheckboxProps): React.ReactElement;

export interface ProgressBarProps { value: number; label?: string; showValue?: boolean }
export declare function ProgressBar(props: ProgressBarProps): React.ReactElement;

export interface StepperProps { steps: string[]; current: number }
export declare function Stepper(props: StepperProps): React.ReactElement;

export interface CardProps extends React.HTMLAttributes<HTMLElement> { title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; tone?: 'warm' | 'cool' | 'raised' }
export declare function Card(props: CardProps): React.ReactElement;

export interface TrendProps { direction?: 'up' | 'down'; tone?: 'up' | 'down' | 'success'; children?: React.ReactNode }
export declare function Trend(props: TrendProps): React.ReactElement;

export interface StatCardProps { label: string; value: string; icon?: IconName; trend?: string; trendDirection?: 'up' | 'down'; trendTone?: 'up' | 'down' | 'success' }
export declare function StatCard(props: StatCardProps): React.ReactElement;

export interface ProductCardProps { category: string; name: string; price: string; moq: string; image?: string; imageAlt?: string; verified?: boolean; onContact?: () => void; onOpen?: () => void }
export declare function ProductCard(props: ProductCardProps): React.ReactElement;

export interface DataTableColumn<R = any> { key: string; label: React.ReactNode; align?: 'left' | 'right' | 'center'; width?: number | string; render?: (row: R) => React.ReactNode }
export interface DataTableProps<R = any> { columns: DataTableColumn<R>[]; rows: R[] }
export declare function DataTable(props: DataTableProps): React.ReactElement;

export interface SideNavProps { items: { label: string; icon: IconName; href?: string }[]; active?: string; portal?: string; footer?: React.ReactNode }
export declare function SideNav(props: SideNavProps): React.ReactElement;

export interface TopBarProps { searchPlaceholder?: string; currency?: string; portal?: string }
export declare function TopBar(props: TopBarProps): React.ReactElement;

export interface PaginationProps { page: number; total: number; onChange?: (page: number) => void }
export declare function Pagination(props: PaginationProps): React.ReactElement;

export interface BreadcrumbProps { items: string[]; caps?: boolean }
export declare function Breadcrumb(props: BreadcrumbProps): React.ReactElement;

export interface AccordionProps { items: { q: React.ReactNode; a: React.ReactNode }[]; defaultOpen?: number }
export declare function Accordion(props: AccordionProps): React.ReactElement;

export interface ChatMessageProps { author: string; role?: string; time?: string; side?: 'incoming' | 'outgoing'; children?: React.ReactNode }
export declare function ChatMessage(props: ChatMessageProps): React.ReactElement;

export interface HelpCardProps { title: string; body?: string; icon?: IconName; points?: { text: string; icon?: IconName; tone?: 'ok' | 'warning' }[]; action?: string; onAction?: () => void }
export declare function HelpCard(props: HelpCardProps): React.ReactElement;

export interface ActivityFeedProps { items: { actor: string; action: string; target: string; time: string }[] }
export declare function ActivityFeed(props: ActivityFeedProps): React.ReactElement;

declare global {
  interface Window {
    Tenzen: {
      Icon: typeof Icon; Logo: typeof Logo; Button: typeof Button; Badge: typeof Badge; Chip: typeof Chip; Tabs: typeof Tabs;
      ToggleGroup: typeof ToggleGroup; TextField: typeof TextField; Select: typeof Select; Checkbox: typeof Checkbox;
      ProgressBar: typeof ProgressBar; Stepper: typeof Stepper; Card: typeof Card; Trend: typeof Trend; StatCard: typeof StatCard;
      ProductCard: typeof ProductCard; DataTable: typeof DataTable; SideNav: typeof SideNav; TopBar: typeof TopBar;
      Pagination: typeof Pagination; Breadcrumb: typeof Breadcrumb; Accordion: typeof Accordion; ChatMessage: typeof ChatMessage;
      HelpCard: typeof HelpCard; ActivityFeed: typeof ActivityFeed;
    };
  }
}
