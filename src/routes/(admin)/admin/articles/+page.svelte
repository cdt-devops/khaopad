<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate } from '$lib/utils';
	import { Button } from '$lib/components/ui';
	import {
		Page,
		DataTable,
		TableToolbar,
		StatusBadge,
		EmptyState,
		confirmAction,
		toast,
		type Column,
		type SortDirection
	} from '$lib/components/admin';
	import PageNav from '$lib/components/PageNav.svelte';
	import type { ArticleRecord } from '$lib/server/content/types';

	type Data = {
		articles: { items: ArticleRecord[] };
		page: number;
		totalPages: number;
		status: ArticleRecord['status'] | null;
		search: string;
		sort: string | null;
		dir: SortDirection;
	};
	let { data }: { data: Data } = $props();

	function onSort(key: string, dir: SortDirection) {
		const url = new URL(page.url);
		url.searchParams.set('sort', key);
		url.searchParams.set('dir', dir);
		// Current route + new query params — no route ID exists to
		// resolve() (same case as TableToolbar's navigateWith).
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(url, { noScroll: true });
	}

	const STATUSES: ArticleRecord['status'][] = ['draft', 'published', 'archived'];

	function statusLabel(s: ArticleRecord['status']) {
		if (s === 'published') return m.status_published();
		if (s === 'draft') return m.status_draft();
		return m.status_archived();
	}

	// TableToolbar owns navigation now. The previous handler assigned
	// `window.location.href`, which forced a full document reload on every
	// filter change — discarding the SPA's loaded modules to re-fetch a
	// page SvelteKit could have swapped client-side.
	const filters = [
		{
			param: 'status',
			label: m.cms_filter_status(),
			options: STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))
		}
	];

	const columns: Column<ArticleRecord>[] = [
		{ key: 'title', header: m.col_title(), sortable: true, cell: titleCell },
		{ key: 'status', header: m.col_status(), sortable: true, cell: statusCell },
		{ key: 'languages', header: m.col_languages(), cell: languagesCell },
		{ key: 'updated', header: m.col_updated(), sortable: true, cell: updatedCell },
		{ key: 'actions', header: m.col_actions(), align: 'right', cell: actionsCell }
	];
</script>

{#snippet titleCell(article: ArticleRecord)}
	<a
		href={resolve('/(admin)/admin/articles/[id]', { id: article.id })}
		class="rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
	>
		{article.localizations.en?.title ?? article.localizations.th?.title ?? article.slug}
	</a>
	<div class="text-xs text-muted-foreground">{article.slug}</div>
{/snippet}

{#snippet statusCell(article: ArticleRecord)}
	<StatusBadge domain="content" status={article.status} />
{/snippet}

{#snippet languagesCell(article: ArticleRecord)}
	<span class="text-muted-foreground">
		{Object.keys(article.localizations).join(', ').toUpperCase()}
	</span>
{/snippet}

{#snippet updatedCell(article: ArticleRecord)}
	<span class="text-muted-foreground">{formatDate(article.updatedAt, getLocale())}</span>
{/snippet}

{#snippet actionsCell(article: ArticleRecord)}
	<form
		method="POST"
		action="?/delete"
		use:enhance={async ({ cancel }) => {
			const name =
				article.localizations.en?.title ?? article.localizations.th?.title ?? article.slug;
			const ok = await confirmAction({
				title: m.admin_delete_named_confirm({ name }),
				body: m.cms_delete_confirm(),
				confirmLabel: m.cms_delete(),
				tone: 'critical'
			});
			if (!ok) {
				cancel();
				return;
			}
			return async ({ result, update }) => {
				await update();
				if (result.type === 'success' || result.type === 'redirect') {
					toast.success(m.admin_toast_deleted({ name }));
				}
			};
		}}
		class="inline"
	>
		<input type="hidden" name="id" value={article.id} />
		<Button type="submit" variant="ghost" size="sm" class="text-destructive">
			{m.cms_delete()}
		</Button>
	</form>
{/snippet}

<svelte:head>
	<title>{m.cms_articles()} — {m.cms_app_name()}</title>
</svelte:head>

<Page
	width="wide"
	title={m.cms_articles()}
	primaryAction={{ label: m.cms_new_article(), href: resolve('/(admin)/admin/articles/new') }}
>

	<TableToolbar searchPlaceholder={m.cms_search_articles()} {filters} />

	<DataTable
		columns={columns}
		rows={data.articles.items}
		getKey={(a) => a.id}
		sortKey={data.sort ?? undefined}
		sortDir={data.dir}
		{onSort}
	>
		{#snippet empty()}
			<!--
				A search that matches nothing must not read as "you have no
				articles" — that looks like data loss rather than a filter.
			-->
			{#if data.search || data.status}
				<p class="text-sm text-muted-foreground">{m.admin_no_results()}</p>
			{:else}
				<EmptyState
					class="border-0"
					title={m.cms_no_articles()}
					description={m.admin_articles_empty_body()}
				>
					{#snippet action()}
						<Button href={resolve('/(admin)/admin/articles/new')}>{m.cms_new_article()}</Button>
					{/snippet}
				</EmptyState>
			{/if}
		{/snippet}
	</DataTable>

	<PageNav page={data.page} totalPages={data.totalPages} class="mt-4" />
</Page>
