<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Slug history retention (months)
    |--------------------------------------------------------------------------
    |
    | How long a superseded `repo_slug_history` row is preserved for 301
    | redirects before `slug-history:purge` is allowed to delete it. The
    | "active" history row (old_slug matches the repo's current slug) is
    | never purged regardless of age so rename-revert URLs keep working.
    |
    */

    'slug_history_retention_months' => env('SLUG_HISTORY_RETENTION_MONTHS', 6),

];
