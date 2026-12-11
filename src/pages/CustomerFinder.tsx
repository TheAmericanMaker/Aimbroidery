import React, { useEffect, useRef, useState } from "react";
import EmptyState from "../components/EmptyState";
import {
  Search,
  Plus,
  MapPin,
  Users,
  Mail,
  Phone,
  Globe,
  Calendar,
  UserPlus,
  Send,
  Sparkles,
  X,
  Building2,
  GraduationCap,
  Trophy,
  Church,
  Heart,
  PartyPopper,
  Landmark,
  Loader2,
  ArrowRightLeft,
  Trash2,
  Rss,
  Pencil,
} from "lucide-react";
import { prospectRepo } from "../lib/repositories";
import type {
  ProspectWithCounts,
  ProspectStatus,
  ProspectType,
  Prospect,
  ProspectContact,
  ProspectOutreach,
} from "../lib/repositories/prospectRepository";
import { discoverProspects, findContacts, generateOutreach, extractFeedsFromHtml } from "../lib/prospectEngine";
import { isWebSearchConfigured, fetchLocationSuggestions, fetchWebpage, type LocationSuggestion } from "../lib/webSearch";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useToast } from "../components/Toast";
import { useAppStore } from "../lib/store";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STATUS_OPTIONS: { value: ProspectStatus; label: string; color: string }[] = [
  { value: "new", label: "New", color: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200" },
  { value: "researching", label: "Researching", color: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200" },
  { value: "contacted", label: "Contacted", color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200" },
  { value: "qualified", label: "Qualified", color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200" },
  { value: "converted", label: "Converted", color: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200" },
  { value: "lost", label: "Lost", color: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300" },
];

const TYPE_OPTIONS: { value: ProspectType; label: string; icon: typeof Building2 }[] = [
  { value: "school", label: "Schools", icon: GraduationCap },
  { value: "sports_team", label: "Sports Teams", icon: Trophy },
  { value: "sports_league", label: "Sports Leagues", icon: Trophy },
  { value: "business", label: "Businesses", icon: Building2 },
  { value: "church", label: "Churches", icon: Church },
  { value: "nonprofit", label: "Nonprofits", icon: Heart },
  { value: "event", label: "Events", icon: PartyPopper },
  { value: "government", label: "Government", icon: Landmark },
];

function getStatusBadge(status: ProspectStatus) {
  const opt = STATUS_OPTIONS.find((s) => s.value === status);
  return opt || STATUS_OPTIONS[0];
}

function getTypeIcon(type: ProspectType) {
  const opt = TYPE_OPTIONS.find((t) => t.value === type);
  return opt?.icon || Building2;
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function CustomerFinder() {
  const { addToast } = useToast();
  const currentUser = useAppStore((s) => s.currentUser);

  const [prospects, setProspects] = useState<ProspectWithCounts[]>([]);
  const [stats, setStats] = useState<prospectRepo.PipelineStats | null>(null);
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProspectStatus | "">("");
  const [typeFilter, setTypeFilter] = useState<ProspectType | "">("");
  const [selectedProspect, setSelectedProspect] = useState<Prospect | null>(null);
  const [webSearchReady, setWebSearchReady] = useState(false);

  // Search panel state
  const [searchLocation, setSearchLocation] = useState("");
  const [searchTypes, setSearchTypes] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);

  // Location autocomplete state
  const [locationSuggestions, setLocationSuggestions] = useState<LocationSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedCanonicalLocation, setSelectedCanonicalLocation] = useState<string | null>(null);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadProspects();
    loadStats();
    isWebSearchConfigured().then(setWebSearchReady);
  }, []);

  async function loadProspects() {
    const filters: { status?: ProspectStatus; type?: ProspectType } = {};
    if (statusFilter) filters.status = statusFilter;
    if (typeFilter) filters.type = typeFilter;
    const rows = await prospectRepo.getAll(filters);
    setProspects(rows);
  }

  async function loadStats() {
    const s = await prospectRepo.getPipelineStats();
    setStats(s);
  }

  useEffect(() => {
    loadProspects();
  }, [statusFilter, typeFilter]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  function handleLocationInputChange(value: string) {
    setSearchLocation(value);
    setSelectedCanonicalLocation(null);
    setActiveSuggestionIndex(-1);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    if (value.trim().length < 3) {
      setLocationSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    debounceTimerRef.current = setTimeout(async () => {
      const suggestions = await fetchLocationSuggestions(value.trim());
      setLocationSuggestions(suggestions);
      setShowSuggestions(suggestions.length > 0);
      setActiveSuggestionIndex(-1);
    }, 300);
  }

  function handleLocationSelect(suggestion: LocationSuggestion) {
    setSearchLocation(suggestion.name);
    setSelectedCanonicalLocation(suggestion.canonical_name);
    setShowSuggestions(false);
    setLocationSuggestions([]);
    setActiveSuggestionIndex(-1);
  }

  function handleLocationKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!showSuggestions || locationSuggestions.length === 0) {
      if (e.key === "Enter") handleSearch();
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveSuggestionIndex((prev) =>
        prev < locationSuggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveSuggestionIndex((prev) =>
        prev > 0 ? prev - 1 : locationSuggestions.length - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeSuggestionIndex >= 0) {
        handleLocationSelect(locationSuggestions[activeSuggestionIndex]);
      } else {
        setShowSuggestions(false);
        handleSearch();
      }
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
      setActiveSuggestionIndex(-1);
    }
  }

  async function handleSearch() {
    if (!searchLocation.trim()) {
      addToast("warning", "Please enter a location to search.");
      return;
    }
    setShowSuggestions(false);
    setSearching(true);
    const locationToSearch = selectedCanonicalLocation || searchLocation.trim();
    try {
      const suggestions = await discoverProspects(
        locationToSearch,
        searchTypes.length > 0 ? searchTypes : undefined
      );

      if (suggestions.length === 0) {
        addToast("info", "No prospects found. Try a different location or broaden your search.");
        setSearching(false);
        return;
      }

      // Log the search
      const search = await prospectRepo.logSearch({
        search_query: `Area search: ${searchLocation}`,
        location: searchLocation,
        result_count: suggestions.length,
        search_provider: webSearchReady ? "web_search" : "ai_knowledge",
        created_by: currentUser?.id ?? null,
      });

      // Save each prospect
      let saved = 0;
      for (const s of suggestions) {
        await prospectRepo.create({
          name: s.name,
          type: s.type || "other",
          location: s.location,
          description: s.description,
          event_name: s.event_name,
          event_date: s.event_date,
          website: s.website,
          calendar_feed_url: s.calendar_feed_url,
          source: webSearchReady ? "web_search" : "ai_suggested",
          search_query: `Area search: ${searchLocation}`,
          search_id: search.lastInsertId,
          created_by: currentUser?.id ?? null,
        });
        saved++;
      }

      addToast("success", `Found and saved ${saved} prospect(s) in ${searchLocation}!`);
      await loadProspects();
      await loadStats();
    } catch (err: any) {
      addToast("error", err?.message || "Error searching for prospects.");
    }
    setSearching(false);
  }

  function toggleSearchType(type: string) {
    setSearchTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  }

  const filtered = prospects.filter((p) => {
    if (!filter) return true;
    const term = filter.toLowerCase();
    return (
      p.name.toLowerCase().includes(term) ||
      p.location?.toLowerCase().includes(term) ||
      p.description?.toLowerCase().includes(term)
    );
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Customer Finder</h1>
          <p className="text-sm text-text-muted mt-1">
            AI-powered prospecting — find potential customers in your area
          </p>
        </div>
      </div>

      {/* Pipeline Stats */}
      {stats && stats.total > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 mb-6">
          {STATUS_OPTIONS.filter((s) => s.value !== "lost").map((s) => (
            <button
              key={s.value}
              onClick={() => setStatusFilter(statusFilter === s.value ? "" : s.value)}
              className={`p-3 rounded-lg border text-center transition-colors cursor-pointer ${
                statusFilter === s.value
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/50"
              }`}
            >
              <div className="text-2xl font-bold">
                {(stats as any)[s.value] || 0}
              </div>
              <div className="text-xs text-text-muted">{s.label}</div>
            </button>
          ))}
          <button
            onClick={() => setStatusFilter(statusFilter === "lost" ? "" : "lost")}
            className={`p-3 rounded-lg border text-center transition-colors cursor-pointer ${
              statusFilter === "lost"
                ? "border-primary bg-primary/5"
                : "border-border hover:border-primary/50"
            }`}
          >
            <div className="text-2xl font-bold">{stats.lost}</div>
            <div className="text-xs text-text-muted">Lost</div>
          </button>
        </div>
      )}

      {/* Search Panel */}
      <div className="bg-surface rounded-lg border border-border p-4 mb-6">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles size={18} className="text-primary" />
          <h2 className="font-semibold text-sm">Find New Prospects</h2>
          {!webSearchReady && (
            <span className="text-xs text-amber-600 ml-2">
              (Web search not configured — using AI knowledge. Configure SerpAPI in Settings for live results.)
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <MapPin size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted z-10" />
            <input
              type="text"
              placeholder="Enter a city, region, or area (e.g. Portland, Oregon)"
              value={searchLocation}
              onChange={(e) => handleLocationInputChange(e.target.value)}
              onKeyDown={handleLocationKeyDown}
              onFocus={() => locationSuggestions.length > 0 && setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
            />
            {showSuggestions && locationSuggestions.length > 0 && (
              <ul className="absolute z-50 top-full left-0 right-0 mt-1 bg-surface border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto">
                {locationSuggestions.map((s, i) => (
                  <li
                    key={s.canonical_name + i}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleLocationSelect(s)}
                    className={`px-3 py-2 text-sm cursor-pointer flex items-center gap-2 ${
                      i === activeSuggestionIndex
                        ? "bg-primary/10 text-primary"
                        : "hover:bg-primary/10"
                    }`}
                  >
                    <MapPin size={14} className="text-text-muted flex-shrink-0" />
                    <span>{s.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            onClick={handleSearch}
            disabled={searching || !searchLocation.trim()}
            className="flex items-center gap-2 bg-primary text-white px-5 py-2 rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            {searching ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Searching...
              </>
            ) : (
              <>
                <Search size={16} />
                Search Area
              </>
            )}
          </button>
        </div>

        {/* Type filters */}
        <div className="flex flex-wrap gap-2 mt-3">
          {TYPE_OPTIONS.map((t) => {
            const Icon = t.icon;
            const selected = searchTypes.includes(t.value);
            return (
              <button
                key={t.value}
                onClick={() => toggleSearchType(t.value)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  selected
                    ? "bg-primary text-white"
                    : "bg-surface-alt text-text-muted hover:bg-primary/10 hover:text-primary"
                }`}
              >
                <Icon size={12} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex gap-3 mb-4">
        <div className="flex-1 relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            placeholder="Filter prospects..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as ProspectType | "")}
          className="px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary bg-surface"
        >
          <option value="">All Types</option>
          {TYPE_OPTIONS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      {/* Prospect List */}
      <div className="bg-surface rounded-lg border border-border overflow-hidden">
        {filtered.length === 0 ? (
          prospects.length === 0 ? (
            <EmptyState icon={Sparkles} title="No prospects yet" description="Search for potential customers in your area to get started." />
          ) : (
            <EmptyState title="No prospects match your filters" />
          )
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left text-xs text-text-muted uppercase tracking-wide border-b border-border">
                <th className="px-4 py-2.5">Prospect</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-center">Contacts</th>
                <th className="px-4 py-2.5 text-center">Outreach</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const badge = getStatusBadge(p.status);
                const TypeIcon = getTypeIcon(p.type);
                return (
                  <tr
                    key={p.id}
                    className="border-t border-border hover:bg-surface-alt cursor-pointer"
                    onClick={() => setSelectedProspect(p)}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-sm text-primary">{p.name}</div>
                      {p.event_name && (
                        <div className="text-xs text-text-muted flex items-center gap-1 mt-0.5">
                          <Calendar size={10} />
                          {p.event_name}
                          {p.event_date && ` — ${p.event_date}`}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-1.5 text-xs text-text-muted">
                        <TypeIcon size={14} />
                        {TYPE_OPTIONS.find((t) => t.value === p.type)?.label || p.type}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-text-muted">
                      {p.location || "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${badge.color}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-center">{p.contact_count}</td>
                    <td className="px-4 py-2.5 text-sm text-center">{p.outreach_count}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Prospect Detail Modal */}
      {selectedProspect && (
        <ProspectDetailModal
          prospect={selectedProspect}
          onClose={() => setSelectedProspect(null)}
          onUpdate={async () => {
            await loadProspects();
            await loadStats();
            // Re-fetch the selected prospect
            const updated = await prospectRepo.getById(selectedProspect.id);
            if (updated) setSelectedProspect(updated);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Prospect Detail Modal
// ---------------------------------------------------------------------------

function ProspectDetailModal({
  prospect,
  onClose,
  onUpdate,
}: {
  prospect: Prospect;
  onClose: () => void;
  onUpdate: () => void;
}) {
  const { addToast } = useToast();
  const [contacts, setContacts] = useState<ProspectContact[]>([]);
  const [outreach, setOutreach] = useState<ProspectOutreach[]>([]);
  const [findingContacts, setFindingContacts] = useState(false);
  const [draftingOutreach, setDraftingOutreach] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editNotes, setEditNotes] = useState(prospect.notes || "");

  // Contact edit state
  const [editingContactId, setEditingContactId] = useState<number | null>(null);
  const [editContactForm, setEditContactForm] = useState({ name: "", title: "", email: "", phone: "" });

  // Website edit state
  const [editingWebsite, setEditingWebsite] = useState(false);
  const [editWebsiteValue, setEditWebsiteValue] = useState(prospect.website || "");
  const [scraping, setScraping] = useState(false);

  // Outreach draft state
  const [outreachDraft, setOutreachDraft] = useState<{ subject: string; body: string } | null>(null);
  const [outreachContactId, setOutreachContactId] = useState<number | null>(null);
  const [editingOutreachId, setEditingOutreachId] = useState<number | null>(null);

  useEffect(() => {
    loadDetails();
  }, [prospect.id]);

  async function loadDetails() {
    const [c, o] = await Promise.all([
      prospectRepo.getContacts(prospect.id),
      prospectRepo.getOutreach(prospect.id),
    ]);
    setContacts(c);
    setOutreach(o);
  }

  async function handleStatusChange(status: ProspectStatus) {
    await prospectRepo.update(prospect.id, { status });
    addToast("success", `Status updated to "${status}"`);
    onUpdate();
  }

  async function handleFindContacts() {
    setFindingContacts(true);
    try {
      const suggestions = await findContacts(prospect.name, prospect.location, prospect.website);
      if (suggestions.length === 0) {
        addToast("info", "No contacts found. Try adding contacts manually.");
        setFindingContacts(false);
        return;
      }
      for (const c of suggestions) {
        await prospectRepo.addContact({
          prospect_id: prospect.id,
          name: c.name,
          title: c.title,
          email: c.email,
          phone: c.phone,
          source: "web_search",
        });
      }
      addToast("success", `Found ${suggestions.length} contact(s)!`);
      await loadDetails();
      onUpdate();
    } catch (err: any) {
      addToast("error", err?.message || "Error finding contacts.");
    }
    setFindingContacts(false);
  }

  async function handleDraftOutreach(contactId?: number) {
    setDraftingOutreach(true);
    setOutreachContactId(contactId ?? null);
    setEditingOutreachId(null);
    try {
      let contact: { name: string; title: string | null; email: string | null } | null = null;
      if (contactId) {
        const c = contacts.find((ct) => ct.id === contactId);
        if (c) contact = { name: c.name, title: c.title, email: c.email };
      } else {
        const primary = contacts.find((c) => c.is_primary) || contacts[0];
        if (primary) contact = { name: primary.name, title: primary.title, email: primary.email };
      }

      const draft = await generateOutreach(prospect, contact);
      setOutreachDraft(draft);
    } catch (err: any) {
      addToast("error", err?.message || "Error drafting outreach.");
    }
    setDraftingOutreach(false);
  }

  async function handleSaveOutreach() {
    if (!outreachDraft) return;
    if (editingOutreachId) {
      await prospectRepo.updateOutreach(editingOutreachId, {
        subject: outreachDraft.subject,
        body: outreachDraft.body,
      });
    } else {
      await prospectRepo.addOutreach({
        prospect_id: prospect.id,
        contact_id: outreachContactId,
        outreach_type: "email",
        subject: outreachDraft.subject,
        body: outreachDraft.body,
        status: "drafted",
      });
    }
    addToast("success", "Outreach draft saved!");
    setOutreachDraft(null);
    setEditingOutreachId(null);
    await loadDetails();
    onUpdate();
  }

  async function handleConvert() {
    try {
      const { customerId } = await prospectRepo.convertToCustomer(prospect.id);
      addToast("success", `Converted to customer #${customerId}!`);
      onUpdate();
      onClose();
    } catch (err: any) {
      addToast("error", err?.message || "Error converting prospect.");
    }
  }

  async function handleDelete() {
    await prospectRepo.remove(prospect.id);
    addToast("success", "Prospect removed.");
    onUpdate();
    onClose();
  }

  async function handleSaveNotes() {
    await prospectRepo.update(prospect.id, { notes: editNotes });
    setEditing(false);
    addToast("success", "Notes saved.");
    onUpdate();
  }

  function startEditContact(c: ProspectContact) {
    setEditingContactId(c.id);
    setEditContactForm({
      name: c.name,
      title: c.title || "",
      email: c.email || "",
      phone: c.phone || "",
    });
  }

  async function handleSaveContact() {
    if (!editingContactId || !editContactForm.name.trim()) return;
    await prospectRepo.updateContact(editingContactId, {
      name: editContactForm.name.trim(),
      title: editContactForm.title.trim() || null,
      email: editContactForm.email.trim() || null,
      phone: editContactForm.phone.trim() || null,
    });
    setEditingContactId(null);
    addToast("success", "Contact updated.");
    await loadDetails();
    onUpdate();
  }

  async function handleDeleteContact(id: number) {
    await prospectRepo.removeContact(id);
    addToast("success", "Contact removed.");
    await loadDetails();
    onUpdate();
  }

  async function handleSaveWebsite() {
    const url = editWebsiteValue.trim();
    await prospectRepo.update(prospect.id, { website: url || null });
    setEditingWebsite(false);
    addToast("success", url ? "Website updated." : "Website removed.");
    onUpdate();
  }

  async function handleScrapeWebsite(url?: string) {
    const websiteToScrape = url || prospect.website;
    if (!websiteToScrape) return;
    setScraping(true);
    try {
      // Find contacts from website
      const suggestions = await findContacts(prospect.name, prospect.location, websiteToScrape);
      let savedCount = 0;
      for (const c of suggestions) {
        await prospectRepo.addContact({
          prospect_id: prospect.id,
          name: c.name,
          title: c.title,
          email: c.email,
          phone: c.phone,
          source: "web_scrape",
        });
        savedCount++;
      }

      // Try to find calendar/RSS feeds
      const html = await fetchWebpage(websiteToScrape, 100_000);
      if (html) {
        const feeds = extractFeedsFromHtml(html, websiteToScrape);
        if (feeds.calendarFeed) {
          await prospectRepo.update(prospect.id, { calendar_feed_url: feeds.calendarFeed });
        }
      }

      if (savedCount > 0) {
        addToast("success", `Found ${savedCount} contact(s) from website!`);
      } else {
        addToast("info", "No contacts found on this website. Try adding contacts manually.");
      }
      await loadDetails();
      onUpdate();
    } catch (err: any) {
      addToast("error", err?.message || "Error scraping website.");
    }
    setScraping(false);
  }

  async function handleAddWebsiteAndScrape() {
    const url = editWebsiteValue.trim();
    if (!url) return;
    await prospectRepo.update(prospect.id, { website: url });
    setEditingWebsite(false);
    onUpdate();
    await handleScrapeWebsite(url);
  }

  const TypeIcon = getTypeIcon(prospect.type as ProspectType);
  const badge = getStatusBadge(prospect.status as ProspectStatus);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4">
      <div className="fixed inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-surface rounded-xl border border-border shadow-xl w-full max-w-2xl max-h-[80vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-surface border-b border-border px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-3">
            <TypeIcon size={20} className="text-primary" />
            <div>
              <h2 className="font-bold text-lg">{prospect.name}</h2>
              <div className="flex items-center gap-2 mt-0.5">
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${badge.color}`}>
                  {badge.label}
                </span>
                <span className="text-xs text-text-muted">
                  {TYPE_OPTIONS.find((t) => t.value === prospect.type)?.label || prospect.type}
                </span>
              </div>
            </div>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text cursor-pointer">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Info */}
          <div className="grid grid-cols-2 gap-4 text-sm">
            {prospect.location && (
              <div className="flex items-center gap-2 text-text-muted">
                <MapPin size={14} /> {prospect.location}
              </div>
            )}
            {/* Website — editable, clickable, scrapeable */}
            <div className="flex items-center gap-2 text-text-muted col-span-2">
              {editingWebsite ? (
                <div className="flex items-center gap-2 w-full">
                  <Globe size={14} className="flex-shrink-0" />
                  <input
                    type="text"
                    value={editWebsiteValue}
                    onChange={(e) => setEditWebsiteValue(e.target.value)}
                    placeholder="https://example.com"
                    className="flex-1 px-2 py-1 border border-border rounded text-sm outline-none focus:border-primary"
                    autoFocus
                  />
                  {prospect.website ? (
                    <>
                      <button onClick={handleSaveWebsite} className="px-2 py-1 bg-primary text-white rounded text-xs cursor-pointer">Save</button>
                      <button onClick={() => setEditingWebsite(false)} className="px-2 py-1 border border-border rounded text-xs cursor-pointer">Cancel</button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={handleAddWebsiteAndScrape}
                        disabled={!editWebsiteValue.trim() || scraping}
                        className="flex items-center gap-1 px-2 py-1 bg-primary text-white rounded text-xs cursor-pointer disabled:opacity-50"
                      >
                        {scraping ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}
                        Save & Scrape
                      </button>
                      <button onClick={() => setEditingWebsite(false)} className="px-2 py-1 border border-border rounded text-xs cursor-pointer">Cancel</button>
                    </>
                  )}
                </div>
              ) : prospect.website ? (
                <>
                  <Globe size={14} className="flex-shrink-0" />
                  <button
                    onClick={() => openUrl(prospect.website!)}
                    className="text-primary hover:text-primary-hover truncate text-left cursor-pointer"
                  >
                    {prospect.website}
                  </button>
                  <button
                    onClick={() => { setEditWebsiteValue(prospect.website || ""); setEditingWebsite(true); }}
                    className="text-text-muted hover:text-primary cursor-pointer flex-shrink-0"
                    title="Edit website"
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    onClick={() => handleScrapeWebsite()}
                    disabled={scraping}
                    className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer disabled:opacity-50 flex-shrink-0"
                    title="Scrape website for contacts & info"
                  >
                    {scraping ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    Scrape
                  </button>
                </>
              ) : (
                <>
                  <Globe size={14} className="flex-shrink-0" />
                  <button
                    onClick={() => { setEditWebsiteValue(""); setEditingWebsite(true); }}
                    className="text-xs text-primary hover:text-primary-hover cursor-pointer"
                  >
                    + Add Website
                  </button>
                </>
              )}
            </div>
            {(prospect as any).calendar_feed_url && (
              <div className="flex items-center gap-2 text-text-muted col-span-2">
                <Rss size={14} className="text-orange-500" />
                <button
                  onClick={() => openUrl((prospect as any).calendar_feed_url)}
                  className="text-primary hover:text-primary-hover text-xs truncate text-left cursor-pointer"
                >
                  Calendar/RSS Feed
                </button>
              </div>
            )}
            {prospect.event_name && (
              <div className="flex items-center gap-2 text-text-muted col-span-2">
                <Calendar size={14} />
                {prospect.event_name}
                {prospect.event_date && ` — ${prospect.event_date}`}
              </div>
            )}
          </div>

          {prospect.description && (
            <p className="text-sm text-text-muted">{prospect.description}</p>
          )}

          {/* Notes */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold">Notes</h3>
              {!editing && (
                <button
                  onClick={() => { setEditNotes(prospect.notes || ""); setEditing(true); }}
                  className="text-xs text-primary hover:text-primary-hover cursor-pointer"
                >
                  Edit
                </button>
              )}
            </div>
            {editing ? (
              <div className="space-y-2">
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary resize-none"
                />
                <div className="flex gap-2">
                  <button onClick={handleSaveNotes} className="px-3 py-1 bg-primary text-white rounded text-xs cursor-pointer">Save</button>
                  <button onClick={() => setEditing(false)} className="px-3 py-1 border border-border rounded text-xs cursor-pointer">Cancel</button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-text-muted">{prospect.notes || "No notes yet."}</p>
            )}
          </div>

          {/* Status Change */}
          <div>
            <h3 className="text-sm font-semibold mb-2">Pipeline Status</h3>
            <div className="flex flex-wrap gap-2">
              {STATUS_OPTIONS.map((s) => (
                <button
                  key={s.value}
                  onClick={() => handleStatusChange(s.value)}
                  disabled={prospect.status === s.value}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:cursor-default ${
                    prospect.status === s.value
                      ? s.color + " ring-2 ring-primary/30"
                      : "bg-surface-alt text-text-muted hover:bg-primary/10"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Contacts Section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Users size={14} />
                Contacts ({contacts.length})
              </h3>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowAddContact(true)}
                  className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer"
                >
                  <Plus size={12} /> Add
                </button>
                <button
                  onClick={handleFindContacts}
                  disabled={findingContacts}
                  className="flex items-center gap-1 text-xs text-primary hover:text-primary-hover cursor-pointer disabled:opacity-50"
                >
                  {findingContacts ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Sparkles size={12} />
                  )}
                  AI Find
                </button>
              </div>
            </div>
            {contacts.length === 0 ? (
              <p className="text-sm text-text-muted">No contacts yet. Use AI Find or add manually.</p>
            ) : (
              <div className="space-y-2">
                {contacts.map((c) => (
                  <div key={c.id} className="p-3 bg-surface-alt rounded-lg">
                    {editingContactId === c.id ? (
                      /* Inline edit form */
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={editContactForm.name}
                            onChange={(e) => setEditContactForm({ ...editContactForm, name: e.target.value })}
                            placeholder="Name *"
                            className="px-2 py-1 border border-border rounded text-sm outline-none focus:border-primary"
                            autoFocus
                          />
                          <input
                            value={editContactForm.title}
                            onChange={(e) => setEditContactForm({ ...editContactForm, title: e.target.value })}
                            placeholder="Title"
                            className="px-2 py-1 border border-border rounded text-sm outline-none focus:border-primary"
                          />
                          <input
                            value={editContactForm.email}
                            onChange={(e) => setEditContactForm({ ...editContactForm, email: e.target.value })}
                            placeholder="Email"
                            className="px-2 py-1 border border-border rounded text-sm outline-none focus:border-primary"
                          />
                          <input
                            value={editContactForm.phone}
                            onChange={(e) => setEditContactForm({ ...editContactForm, phone: e.target.value })}
                            placeholder="Phone"
                            className="px-2 py-1 border border-border rounded text-sm outline-none focus:border-primary"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={handleSaveContact}
                            disabled={!editContactForm.name.trim()}
                            className="px-3 py-1 bg-primary text-white rounded text-xs cursor-pointer disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingContactId(null)}
                            className="px-3 py-1 border border-border rounded text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Read-only display with edit/delete/outreach actions */
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-sm font-medium">
                            {c.name}
                            {c.is_primary ? (
                              <span className="ml-2 text-xs text-primary font-normal">Primary</span>
                            ) : null}
                          </div>
                          {c.title && <div className="text-xs text-text-muted">{c.title}</div>}
                          <div className="flex items-center gap-3 mt-1">
                            {c.email && (
                              <span className="text-xs text-text-muted flex items-center gap-1">
                                <Mail size={10} /> {c.email}
                              </span>
                            )}
                            {c.phone && (
                              <span className="text-xs text-text-muted flex items-center gap-1">
                                <Phone size={10} /> {c.phone}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => startEditContact(c)}
                            className="p-1 text-text-muted hover:text-primary rounded cursor-pointer"
                            title="Edit contact"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            onClick={() => handleDeleteContact(c.id)}
                            className="p-1 text-text-muted hover:text-red-600 rounded cursor-pointer"
                            title="Remove contact"
                          >
                            <Trash2 size={12} />
                          </button>
                          <button
                            onClick={() => handleDraftOutreach(c.id)}
                            disabled={draftingOutreach}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-primary hover:bg-primary/10 rounded cursor-pointer disabled:opacity-50"
                          >
                            <Send size={12} /> Outreach
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add Contact Form */}
          {showAddContact && (
            <AddContactForm
              prospectId={prospect.id}
              onSaved={() => { setShowAddContact(false); loadDetails(); onUpdate(); }}
              onCancel={() => setShowAddContact(false)}
            />
          )}

          {/* Outreach Draft */}
          {outreachDraft && (
            <div className="border border-primary/30 rounded-lg p-4 bg-primary/5">
              <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
                <Send size={14} className="text-primary" />
                Outreach Draft
              </h3>
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-text-muted">Subject</label>
                  <input
                    value={outreachDraft.subject}
                    onChange={(e) => setOutreachDraft({ ...outreachDraft, subject: e.target.value })}
                    className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs text-text-muted">Body</label>
                  <textarea
                    value={outreachDraft.body}
                    onChange={(e) => setOutreachDraft({ ...outreachDraft, body: e.target.value })}
                    rows={8}
                    className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary mt-1 resize-none"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handleSaveOutreach}
                    className="flex items-center gap-1 px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium cursor-pointer hover:bg-primary-hover"
                  >
                    Save Draft
                  </button>
                  <button
                    onClick={() => { setOutreachDraft(null); setEditingOutreachId(null); }}
                    className="px-4 py-2 border border-border rounded-lg text-sm cursor-pointer hover:bg-surface-alt"
                  >
                    Discard
                  </button>
                </div>
              </div>
            </div>
          )}

          {!outreachDraft && contacts.length > 0 && (
            <button
              onClick={() => handleDraftOutreach()}
              disabled={draftingOutreach}
              className="flex items-center gap-2 px-4 py-2 bg-primary/10 text-primary rounded-lg text-sm font-medium cursor-pointer hover:bg-primary/20 disabled:opacity-50 w-full justify-center"
            >
              {draftingOutreach ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Generating draft...
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  Draft Outreach Email
                </>
              )}
            </button>
          )}

          {/* Outreach History */}
          {outreach.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-2">Outreach History</h3>
              <div className="space-y-2">
                {outreach.map((o) => (
                  <div
                    key={o.id}
                    className="p-3 bg-surface-alt rounded-lg cursor-pointer hover:bg-primary/5 transition-colors"
                    onClick={() => {
                      setOutreachDraft({ subject: o.subject || "", body: o.body || "" });
                      setOutreachContactId(o.contact_id);
                      setEditingOutreachId(o.id);
                    }}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium">{o.subject || "(no subject)"}</span>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          o.status === "sent" ? "bg-green-100 text-green-800" :
                          o.status === "replied" ? "bg-blue-100 text-blue-800" :
                          o.status === "drafted" ? "bg-gray-100 text-gray-800" :
                          "bg-red-100 text-red-800"
                        }`}>
                          {o.status}
                        </span>
                        <span className="text-xs text-primary">Open</span>
                      </div>
                    </div>
                    <div className="text-xs text-text-muted">{o.created_at}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-2 pt-2 border-t border-border">
            {prospect.status !== "converted" && (
              <button
                onClick={handleConvert}
                className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium cursor-pointer hover:bg-green-700"
              >
                <ArrowRightLeft size={14} />
                Convert to Customer
              </button>
            )}
            <button
              onClick={handleDelete}
              className="flex items-center gap-2 px-4 py-2 text-red-600 border border-red-200 rounded-lg text-sm font-medium cursor-pointer hover:bg-red-50 ml-auto"
            >
              <Trash2 size={14} />
              Remove
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add Contact Form
// ---------------------------------------------------------------------------

function AddContactForm({
  prospectId,
  onSaved,
  onCancel,
}: {
  prospectId: number;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await prospectRepo.addContact({
      prospect_id: prospectId,
      name: name.trim(),
      title: title.trim() || null,
      email: email.trim() || null,
      phone: phone.trim() || null,
      source: "manual",
    });
    onSaved();
  }

  return (
    <form onSubmit={handleSubmit} className="border border-border rounded-lg p-4 space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-2">
        <UserPlus size={14} /> Add Contact
      </h4>
      <div className="grid grid-cols-2 gap-3">
        <input
          placeholder="Name *"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          className="px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
        <input
          placeholder="Title (e.g. Coach, Director)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
        <input
          placeholder="Phone"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
        />
      </div>
      <div className="flex gap-2">
        <button type="submit" className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium cursor-pointer hover:bg-primary-hover">
          Save Contact
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 border border-border rounded-lg text-sm cursor-pointer hover:bg-surface-alt">
          Cancel
        </button>
      </div>
    </form>
  );
}
