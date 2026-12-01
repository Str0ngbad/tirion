'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NAV_ITEMS, type NavItem, type NavCategory, type NavDirectLink } from './navigation-config';
import { useCurrentUser } from '@/lib/hooks/use-current-user';

export function GlobalNav() {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const [openCategory, setOpenCategory] = useState<'production' | 'configuration' | null>(null);
  const [pinnedCategory, setPinnedCategory] = useState<'production' | 'configuration' | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const categories = NAV_ITEMS.filter((i): i is NavCategory => i.type === 'category');

  const activeCategoryId = categories.find((cat) =>
    cat.surfaces.some((s) => pathname === s.href || pathname.startsWith(s.href + '/'))
  )?.id ?? null;

  const activeSurfaceHref = categories
    .flatMap((c) => c.surfaces)
    .find((s) => pathname === s.href || pathname.startsWith(s.href + '/'))?.href ?? null;

  const effectiveOpen = pinnedCategory ?? openCategory;

  useEffect(() => {
    if (!pinnedCategory) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPinnedCategory(null);
        setOpenCategory(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [pinnedCategory]);

  const handleContainerMouseEnter = (categoryId: 'production' | 'configuration') => {
    if (pinnedCategory && pinnedCategory !== categoryId) {
      setPinnedCategory(null);
    }
    setOpenCategory(categoryId);
  };

  const handleContainerMouseLeave = (categoryId: 'production' | 'configuration') => {
    if (pinnedCategory) return;
    setOpenCategory((current) => (current === categoryId ? null : current));
  };

  const handleButtonClick = (categoryId: 'production' | 'configuration') => {
    if (pinnedCategory === categoryId) {
      setPinnedCategory(null);
      setOpenCategory(null);
    } else {
      setPinnedCategory(categoryId);
      setOpenCategory(categoryId);
    }
  };

  return (
    <nav ref={containerRef} className="border-b bg-background shrink-0">
      <div className="flex items-center px-4 h-12">
        <Link
          href="/"
          className="text-sm font-semibold text-foreground hover:text-foreground/80 transition-colors mr-6"
        >
          Tirion
        </Link>

        <div className="flex items-center">
          {NAV_ITEMS.map((item) => {
            if (item.type === 'link') {
              return (
                <DirectLink
                  key={item.slug}
                  item={item}
                  pathname={pathname}
                  userRole={user?.role}
                />
              );
            }

            return (
              <CategoryButton
                key={item.id}
                category={item}
                isActive={activeCategoryId === item.id}
                isOpen={effectiveOpen === item.id}
                onContainerMouseEnter={() => handleContainerMouseEnter(item.id)}
                onContainerMouseLeave={() => handleContainerMouseLeave(item.id)}
                onClick={() => handleButtonClick(item.id)}
                activeSurfaceHref={activeSurfaceHref}
                userRole={user?.role}
              />
            );
          })}
        </div>
      </div>
    </nav>
  );
}

function DirectLink({
  item,
  pathname,
  userRole,
}: {
  item: NavDirectLink;
  pathname: string;
  userRole: string | undefined;
}) {
  if (userRole && item.hiddenForRoles?.includes(userRole as never)) return null;

  const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
  return (
    <Link
      href={item.href}
      className={cn(
        'flex items-center px-4 py-3 text-sm transition-colors',
        isActive
          ? 'text-foreground border-b-2 border-primary -mb-px font-medium'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      {item.label}
    </Link>
  );
}

interface CategoryButtonProps {
  category: NavCategory;
  isActive: boolean;
  isOpen: boolean;
  onContainerMouseEnter: () => void;
  onContainerMouseLeave: () => void;
  onClick: () => void;
  activeSurfaceHref: string | null;
  userRole: string | undefined;
}

function CategoryButton({
  category,
  isActive,
  isOpen,
  onContainerMouseEnter,
  onContainerMouseLeave,
  onClick,
  activeSurfaceHref,
  userRole,
}: CategoryButtonProps) {
  if (userRole && category.hiddenForRoles?.includes(userRole as never)) return null;
  return (
    <div
      className="relative"
      onMouseEnter={onContainerMouseEnter}
      onMouseLeave={onContainerMouseLeave}
    >
      <button
        className={cn(
          'flex items-center gap-1 px-4 py-3 text-sm transition-colors',
          isActive
            ? 'text-foreground border-b-2 border-primary -mb-px font-medium'
            : 'text-muted-foreground hover:text-foreground'
        )}
        onClick={onClick}
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        {category.label}
        <ChevronDown
          className={cn('h-3 w-3 transition-transform', isOpen && 'rotate-180')}
        />
      </button>

      {isOpen && (
        <div className="absolute top-full left-0 min-w-[240px] bg-background border border-border rounded-b-md shadow-md z-50">
          {category.surfaces.length === 0 ? (
            <div className="px-4 py-3 text-xs text-muted-foreground italic">
              Production views will be added in upcoming releases.
            </div>
          ) : (
            <ul className="py-1">
              {category.surfaces.map((surface) => {
                const isActiveSurface = activeSurfaceHref === surface.href;
                return (
                  <li key={surface.slug}>
                    <Link
                      href={surface.href}
                      className={cn(
                        'block px-4 py-2 text-sm transition-colors',
                        isActiveSurface
                          ? 'text-foreground border-l-2 border-primary pl-[14px] font-medium bg-muted/30'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted/30'
                      )}
                    >
                      {surface.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
