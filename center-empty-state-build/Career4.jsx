import { useId, useMemo, useRef, useState } from 'react';
import { Select } from 'radix-ui';
import { ArrowRight, Check, ChevronDown, Clock, DollarSign, MapPin, Search, Users } from 'lucide-react';
import './career4.css';

// Adapted from the Career 4 component supplied by the owner (Watermelon UI).
const applyDemo = job => window.alert(`Applying: ${job.title}`);
const DEFAULT_JOBS = [
  { id: 1, title: 'Talent Acquisition Specialist', location: 'United States', type: 'Full-time', salaryRange: '$100 - $120', onApply: applyDemo },
  { id: 2, title: 'Employer Branding Manager', location: 'United States', type: 'Full-time', salaryRange: '$100 - $120', onApply: applyDemo },
  { id: 3, title: 'HR Marketing Strategist', location: 'United States', type: 'Part-time', salaryRange: '$100 - $120', onApply: applyDemo },
  { id: 4, title: 'People & Culture Coordinator', location: 'United Kingdom', type: 'Full-time', salaryRange: '$100 - $120', onApply: applyDemo },
  { id: 5, title: 'Recruitment Marketing Lead', location: 'United States', type: 'Remote', salaryRange: '$100 - $120', onApply: applyDemo },
];

function FilterDropdown({ label, options, value, onChange }) {
  return (
    <div className="hcareer-filter">
      <Select.Root value={value || 'all'} onValueChange={next => onChange(next === 'all' ? '' : next)}>
        <Select.Trigger type="button" className="hcareer-select-trigger" aria-label={label}>
          <Select.Value placeholder={label} />
          <Select.Icon><ChevronDown size={14} aria-hidden="true" /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="hcareer-select-menu" position="popper" sideOffset={5}>
            <Select.Viewport>
              {[{ value: 'all', label }, ...options.map(option => ({ value: option, label: option }))].map(option => (
                <Select.Item key={option.value} value={option.value} className="hcareer-select-option">
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

function MetaItem({ icon: Icon, label }) {
  return <span className="hcareer-meta-item"><Icon size={11} aria-hidden="true" />{label}</span>;
}

function JobRow({ job }) {
  return (
    <div className="hcareer-job hcareer-row">
      <div className="hcareer-job-copy">
        <h3>{job.title}</h3>
        <div className="hcareer-meta">
          <MetaItem icon={MapPin} label={job.location} />
          <span className="hcareer-dot" aria-hidden="true">•</span>
          <MetaItem icon={Clock} label={job.type} />
          <span className="hcareer-dot" aria-hidden="true">•</span>
          <MetaItem icon={DollarSign} label={job.salaryRange} />
        </div>
      </div>
      <button type="button" className="hcareer-apply" onClick={() => job.onApply?.(job)} aria-label={`Apply: ${job.title}`}>
        Apply <ArrowRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function Career4({
  eyebrow = 'Join our HR team',
  heading = 'Exciting roles in modern HR',
  description = 'Shape the future of talent acquisition and people culture.',
  jobs = DEFAULT_JOBS,
  footerLabel = 'Looking for more opportunities?',
  footerCTA = 'See all open roles',
  onFooterCTA,
  className = '',
}) {
  const headingId = useId();
  const list = useRef(null);
  const [locationFilter, setLocationFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState('');
  const [search, setSearch] = useState('');
  const locations = useMemo(() => [...new Set(jobs.map(job => job.location))], [jobs]);
  const types = useMemo(() => [...new Set(jobs.map(job => job.type))], [jobs]);
  const filtered = useMemo(() => {
    let result = jobs;
    if (locationFilter) result = result.filter(job => job.location === locationFilter);
    if (typeFilter) result = result.filter(job => job.type === typeFilter);
    if (search) result = result.filter(job => job.title.toLowerCase().includes(search.toLowerCase()));
    if (sortBy === 'Title A–Z') result = [...result].sort((a, b) => a.title.localeCompare(b.title));
    if (sortBy === 'Title Z–A') result = [...result].sort((a, b) => b.title.localeCompare(a.title));
    return result;
  }, [jobs, locationFilter, typeFilter, search, sortBy]);

  function showAll() {
    if (onFooterCTA) { onFooterCTA(); return; }
    setLocationFilter(''); setTypeFilter(''); setSortBy(''); setSearch('');
    list.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <section className={`hcareer ${className}`} aria-labelledby={headingId} lang="en">
      <header className="hcareer-head">
        <span className="hcareer-eyebrow"><Users size={12} aria-hidden="true" />{eyebrow}</span>
        <h2 id={headingId}>{heading}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="hcareer-toolbar">
        <div className="hcareer-filters">
          <FilterDropdown label="All locations" options={locations} value={locationFilter} onChange={setLocationFilter} />
          <FilterDropdown label="All types" options={types} value={typeFilter} onChange={setTypeFilter} />
          <FilterDropdown label="Sort by" options={['Title A–Z', 'Title Z–A']} value={sortBy} onChange={setSortBy} />
        </div>
        <div className="hcareer-search">
          <Search size={13} aria-hidden="true" />
          <input type="text" placeholder="Search roles" aria-label="Search roles" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
      </div>
      <div className="hcareer-jobs" ref={list} aria-live="polite" aria-relevant="additions text">
        {filtered.length ? filtered.map(job => <JobRow key={job.id} job={job} />) : <p className="hcareer-empty">No roles match — try adjusting your filters.</p>}
      </div>
      <footer className="hcareer-footer">
        <p>{footerLabel}</p>
        <button type="button" onClick={showAll}>{footerCTA}<ArrowRight size={14} aria-hidden="true" /></button>
      </footer>
    </section>
  );
}
