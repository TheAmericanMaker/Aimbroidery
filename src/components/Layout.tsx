import { NavLink, Outlet } from "react-router-dom";
import {
  LayoutDashboard,
  ShoppingCart,
  ListChecks,
  Users,
  Palette,
  FileText,
  Ribbon,
  ClipboardList,
  BarChart3,
  TrendingUp,
  Zap,
  BookOpen,
  Settings,
  Bot,
  Trash2,
  Search,
  Sun,
  Moon,
  Monitor,
  LogOut,
  Mail,
  UserSearch,
  CalendarDays,
  CheckSquare,
  Terminal,
  Pin,
  PinOff,
  GripVertical,
  ChevronLeft,
  Menu,
  type LucideIcon,
} from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { SearchModal } from "./SearchModal";
import { AIFloatingPanel, AIFab } from "./AIFloatingPanel";
import { DebugConsole } from "./DebugConsole";
import { setTheme, getCurrentTheme, type Theme } from "../lib/theme";
import { useKeyboardShortcuts, ShortcutsHelp } from "../lib/keyboard";
import { ProductLogo } from "./ProductLogo";
import { getVersion } from "@tauri-apps/api/app";
import { useAppStore } from "../lib/store";

import { UpdateChecker } from "./UpdateChecker";
import { SyncHealthBadge } from "./SyncHealthBadge";
import { settingsRepo } from "../lib/repositories";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

interface NavItemDef {
  id: string;
  icon: LucideIcon;
  label: string;

  defaultPinned?: boolean;
  to?: string;
  onClick?: () => void;
  shortcut?: string;
  isActive?: boolean;
}

interface ToolbarConfig {
  order: string[];
  pinned: string[];
}

// Action item IDs use __ prefix to distinguish from route paths
const ALL_NAV_ITEMS: NavItemDef[] = [
  { id: "/", icon: LayoutDashboard, label: "Dashboard", to: "/" },
  { id: "/orders", icon: ShoppingCart, label: "Orders", to: "/orders" },
  { id: "/production", icon: ListChecks, label: "Production", to: "/production" },
  { id: "/calendar", icon: CalendarDays, label: "Calendar", to: "/calendar" },
  { id: "/tasks", icon: CheckSquare, label: "Tasks", to: "/tasks" },
  { id: "/customers", icon: Users, label: "Customers", to: "/customers" },
  { id: "/designs", icon: Palette, label: "Designs", to: "/designs" },
  { id: "/thread-inventory", icon: Ribbon, label: "Inventory", to: "/thread-inventory" },
  { id: "/purchase-orders", icon: ClipboardList, label: "Purchase Orders", to: "/purchase-orders" },
  { id: "/invoices", icon: FileText, label: "Invoices", to: "/invoices" },
  { id: "/reports", icon: BarChart3, label: "Reports", to: "/reports" },
  { id: "/customer-finder", icon: UserSearch, label: "Customer Finder", to: "/customer-finder" },
  { id: "/production-analytics", icon: TrendingUp, label: "Analytics", to: "/production-analytics" },
  { id: "/automation", icon: Zap, label: "Automation", to: "/automation" },
  { id: "/mailbox", icon: Mail, label: "Mailbox", to: "/mailbox" },
  { id: "/trash", icon: Trash2, label: "Trash", to: "/trash" },
  { id: "/user-guide", icon: BookOpen, label: "User Guide", to: "/user-guide" },
  { id: "/settings", icon: Settings, label: "Settings", to: "/settings", defaultPinned: true },
  { id: "__search", icon: Search, label: "Search..." },
  { id: "__ai", icon: Bot, label: "AI Assistant" },
  { id: "__debug", icon: Terminal, label: "Debug" },
  { id: "__theme", icon: Monitor, label: "Theme" },
];

function getAvailableItems(): NavItemDef[] {
  return ALL_NAV_ITEMS;
}


function defaultConfig(available: NavItemDef[]): ToolbarConfig {
  return {
    order: available.filter((i) => !i.defaultPinned).map((i) => i.id),
    pinned: available.filter((i) => i.defaultPinned).map((i) => i.id),
  };
}

function mergeConfig(saved: ToolbarConfig, available: NavItemDef[]): ToolbarConfig {
  const availableIds = available.map((i) => i.id);
  const inSaved = (id: string) => saved.order.includes(id) || saved.pinned.includes(id);

  const order = [
    ...saved.order.filter((id) => availableIds.includes(id) && !saved.pinned.includes(id)),
    ...available.filter((i) => !inSaved(i.id) && !i.defaultPinned).map((i) => i.id),
  ];
  const pinned = [
    ...saved.pinned.filter((id) => availableIds.includes(id)),
    ...available.filter((i) => !inSaved(i.id) && i.defaultPinned).map((i) => i.id),
  ];
  return { order, pinned };
}

const themeIcons = { light: Sun, dark: Moon, system: Monitor };
const themeCycle: Record<Theme, Theme> = { light: "dark", dark: "system", system: "light" };

// ── Sortable nav item ───────────────────────────────────────────────────────

interface SortableNavItemProps {
  item: NavItemDef;
  onPin: (id: string) => void;
  collapsed?: boolean;
}

function SortableNavItem({ item, onPin, collapsed }: SortableNavItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };


  const inner = item.to ? (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        `flex items-center ${collapsed ? "justify-center px-0" : "gap-3 pl-6 pr-8"} py-2.5 text-sm transition-colors w-full ${
          isActive
            ? "bg-sidebar-active text-white font-medium"
            : "text-white/70 hover:bg-sidebar-hover hover:text-white"
        }`
      }
    >
      <item.icon size={18} />
      {!collapsed && item.label}
    </NavLink>
  ) : (
    <button
      onClick={item.onClick}
      title={collapsed ? item.label : undefined}
      className={`flex items-center ${collapsed ? "justify-center px-0" : "gap-3 pl-6 pr-8"} py-2.5 text-sm transition-colors w-full cursor-pointer ${
        item.isActive
          ? "bg-sidebar-active text-white font-medium"
          : "text-white/70 hover:bg-sidebar-hover hover:text-white"
      }`}
    >
      <item.icon size={18} />
      {!collapsed && item.label}
      {!collapsed && item.shortcut && (
        <kbd className="ml-auto text-xs bg-white/10 px-1.5 py-0.5 rounded">{item.shortcut}</kbd>
      )}
    </button>
  );

  return (
    <div ref={setNodeRef} style={style} className="group relative flex items-center">
      {!collapsed && (
        <button
          {...attributes}
          {...listeners}
          tabIndex={-1}
          className="absolute left-0 flex items-center justify-center w-5 h-full text-white/0 group-hover:text-white/60 hover:!text-white/80 transition-colors cursor-grab active:cursor-grabbing z-10"
          aria-label="Drag to reorder"
        >
          <GripVertical size={14} />
        </button>
      )}

      {inner}

      {!collapsed && (
        <button
          onClick={() => onPin(item.id)}
          className="absolute right-2 p-1 text-white/50 hover:!text-white transition-colors z-10"
          title="Pin to bottom"
          aria-label={`Pin ${item.label} to bottom`}
        >
          <Pin size={13} />
        </button>
      )}
    </div>
  );
}

// ── Pinned item ─────────────────────────────────────────────────────────────

interface PinnedNavItemProps {
  item: NavItemDef;
  onUnpin: (id: string) => void;
  collapsed?: boolean;
}

function PinnedNavItem({ item, onUnpin, collapsed }: PinnedNavItemProps) {
  const baseClass = `flex items-center ${collapsed ? "justify-center px-0" : "gap-3 px-4 pr-8"} py-2.5 text-sm border-t border-white/10 transition-colors w-full`;

  const inner = item.to ? (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        `${baseClass} ${
          isActive
            ? "bg-sidebar-active text-white font-medium"
            : "text-white/70 hover:bg-sidebar-hover hover:text-white"
        }`
      }
    >
      <item.icon size={18} />
      {!collapsed && item.label}
    </NavLink>
  ) : (
    <button
      onClick={item.onClick}
      title={collapsed ? item.label : undefined}
      className={`${baseClass} cursor-pointer ${
        item.isActive
          ? "bg-sidebar-active text-white font-medium"
          : "text-white/70 hover:text-white hover:bg-sidebar-hover"
      }`}
    >
      <item.icon size={18} />
      {!collapsed && item.label}
      {!collapsed && item.shortcut && (
        <kbd className="ml-auto text-xs bg-white/10 px-1.5 py-0.5 rounded">{item.shortcut}</kbd>
      )}
    </button>
  );

  return (
    <div className="group relative flex items-center">
      {inner}
      {!collapsed && (
        <button
          onClick={() => onUnpin(item.id)}
          className="absolute right-2 p-1 text-white/50 hover:!text-white transition-colors"
          title="Unpin"
          aria-label={`Unpin ${item.label}`}
        >
          <PinOff size={13} />
        </button>
      )}
    </div>
  );
}

// ── Layout ──────────────────────────────────────────────────────────────────

export function Layout() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [appVersion, setAppVersion] = useState("");

  const [theme, setThemeState] = useState<Theme>(getCurrentTheme());
  const [toolbarConfig, setToolbarConfig] = useState<ToolbarConfig>(() =>
    defaultConfig(getAvailableItems())
  );


  const currentUser = useAppStore((s) => s.currentUser);
  const logout = useAppStore((s) => s.logout);
  const aiChatOpen = useAppStore((s) => s.aiChatOpen);
  const toggleAiChat = useAppStore((s) => s.toggleAiChat);
  const debugConsoleOpen = useAppStore((s) => s.debugConsoleOpen);
  const toggleDebugConsole = useAppStore((s) => s.toggleDebugConsole);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const hydrateSidebar = useAppStore((s) => s.hydrateSidebar);
  const handleAiToggle = useCallback(() => toggleAiChat(), [toggleAiChat]);

  const { showHelp, setShowHelp, shortcuts } = useKeyboardShortcuts({
    openSearch: () => setSearchOpen(true),
    toggleAiChat: handleAiToggle,
    toggleDebugConsole,
  });

  // Load saved toolbar config and sidebar state from settings
  useEffect(() => {
    settingsRepo.get("toolbar_config").then((raw) => {
      if (!raw) return;
      try {
        const saved: ToolbarConfig = JSON.parse(raw);
        setToolbarConfig(mergeConfig(saved, getAvailableItems()));
      } catch {
        // ignore corrupt config
      }
    });
    hydrateSidebar();
  }, []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => {});
  }, []);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "k") {
      e.preventDefault();
      setSearchOpen((prev) => !prev);
    }
  }, []);

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  function saveConfig(config: ToolbarConfig) {
    settingsRepo.set("toolbar_config", JSON.stringify(config));
  }

  function cycleTheme() {
    const next = themeCycle[theme];
    setThemeState(next);
    setTheme(next);
  }

  function handlePin(id: string) {
    const config: ToolbarConfig = {
      order: toolbarConfig.order.filter((i) => i !== id),
      pinned: [...toolbarConfig.pinned, id],
    };
    setToolbarConfig(config);
    saveConfig(config);
  }

  function handleUnpin(id: string) {
    const config: ToolbarConfig = {
      order: [...toolbarConfig.order, id],
      pinned: toolbarConfig.pinned.filter((i) => i !== id),
    };
    setToolbarConfig(config);
    saveConfig(config);
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = toolbarConfig.order.indexOf(active.id as string);
    const newIndex = toolbarConfig.order.indexOf(over.id as string);
    const newOrder = arrayMove(toolbarConfig.order, oldIndex, newIndex);
    const config: ToolbarConfig = { ...toolbarConfig, order: newOrder };
    setToolbarConfig(config);
    saveConfig(config);
  }

  // Inject dynamic state into action items at render time
  const ThemeIcon = themeIcons[theme];
  function resolveItem(item: NavItemDef): NavItemDef {
    switch (item.id) {
      case "__search": return { ...item, onClick: () => setSearchOpen(true), shortcut: "Ctrl+K" };
      case "__ai":    return { ...item, onClick: handleAiToggle, shortcut: "Ctrl+J", isActive: aiChatOpen };
      case "__debug": return { ...item, onClick: toggleDebugConsole, shortcut: "Ctrl+D", isActive: debugConsoleOpen };
      case "__theme": return { ...item, icon: ThemeIcon, label: theme.charAt(0).toUpperCase() + theme.slice(1), onClick: cycleTheme };
      default:        return item;
    }
  }

  const available = getAvailableItems();
  const itemMap = Object.fromEntries(available.map((i) => [i.id, i]));

  const orderedItems = toolbarConfig.order.map((id) => itemMap[id]).filter(Boolean).map(resolveItem);
  const pinnedItems = toolbarConfig.pinned.map((id) => itemMap[id]).filter(Boolean).map(resolveItem);

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Sidebar */}
      <aside className={`${sidebarCollapsed ? "w-14" : "w-56"} bg-sidebar-bg text-white flex flex-col shrink-0 transition-all duration-200`}>
        {/* Header with logo + collapse toggle */}
        <div className={`h-14 px-3 border-b border-white/10 flex items-center ${sidebarCollapsed ? "justify-center" : "justify-between"}`}>
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <ProductLogo size={28} />
              <div className="min-w-0">
                <h1 className="text-lg font-bold tracking-tight leading-tight">Aimbroidery</h1>
                {appVersion && (
                  <p className="text-[10px] text-white/60 leading-none">v{appVersion}</p>
                )}
              </div>
            </div>
          )}
          <button
            onClick={toggleSidebar}
            className="p-1.5 rounded hover:bg-sidebar-hover text-white/60 hover:text-white transition-colors"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <Menu size={16} /> : <ChevronLeft size={16} />}
          </button>
        </div>

        {/* Scrollable nav */}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={toolbarConfig.order} strategy={verticalListSortingStrategy}>
            <nav className="flex-1 py-2 overflow-y-auto" aria-label="Main navigation">
              {orderedItems.map((item) => (
                <SortableNavItem key={item.id} item={item} onPin={handlePin} collapsed={sidebarCollapsed} />
              ))}
            </nav>
          </SortableContext>
        </DndContext>

        {/* Pinned items */}
        {pinnedItems.length > 0 && (
          <div>
            {!sidebarCollapsed && (
              <div className="px-4 pt-1.5 pb-0.5 border-t border-white/10">
                <span className="text-[10px] text-white/60 uppercase tracking-widest">Pinned</span>
              </div>
            )}
            {sidebarCollapsed && <div className="border-t border-white/10" />}
            {pinnedItems.map((item) => (
              <PinnedNavItem key={item.id} item={item} onUnpin={handleUnpin} collapsed={sidebarCollapsed} />
            ))}
          </div>
        )}

        {/* User info — always at the very bottom */}
        {currentUser && (
          <div className={`flex items-center ${sidebarCollapsed ? "justify-center" : "gap-2"} px-4 py-2.5 text-sm border-t border-white/10`}>
            {sidebarCollapsed ? (
              <button
                onClick={logout}
                className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-white/70 text-xs font-medium hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
                title={`${currentUser.name} (${currentUser.role}) — Sign out`}
                aria-label="Sign out"
              >
                {currentUser.name.charAt(0).toUpperCase()}
              </button>
            ) : (
              <>
                <div className="flex-1 min-w-0">
                  <div className="text-white/70 text-xs truncate">{currentUser.name}</div>
                  <div className="text-white/60 text-[10px] capitalize">{currentUser.role}</div>
                </div>
                <button
                  onClick={logout}
                  className="text-white/60 hover:text-white transition-colors cursor-pointer"
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut size={14} />
                </button>
              </>
            )}
          </div>
        )}
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-auto">
        <Outlet />
      </main>

      <AIFloatingPanel />
      <AIFab />
      {debugConsoleOpen && <DebugConsole />}
      <UpdateChecker />
      <SyncHealthBadge />
      {searchOpen && <SearchModal onClose={() => setSearchOpen(false)} />}
      {showHelp && <ShortcutsHelp shortcuts={shortcuts} onClose={() => setShowHelp(false)} />}


    </div>
  );
}