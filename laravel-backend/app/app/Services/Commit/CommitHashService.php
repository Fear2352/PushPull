<?php

namespace App\Services\Commit;

class CommitHashService
{
    /**
     * Compute the SHA-256 commit hash.
     *
     * Format: sha256("{type}|{repo_id}|{parent_hash}|{merge_parent_hash_or_none}|{canonical_content}")
     *
     * @param string $type Type prefix: 'eb' (exercise bundle), 'wo' (workout), 'pr' (program)
     * @param int $repoId The parent repo ID
     * @param string|null $parentHash Hash of the parent commit, or null for root commits
     * @param string|null $mergeParentHash Hash of the merge parent commit, or null for non-merge commits
     * @param array $content The snapshot content to canonicalize (sorted keys)
     */
    public function compute(
        string $type,
        int $repoId,
        ?string $parentHash,
        ?string $mergeParentHash,
        array $content,
    ): string {
        $canonical = $this->canonicalize($content);

        $payload = implode('|', [
            $type,
            $repoId,
            $parentHash ?? 'none',
            $mergeParentHash ?? 'none',
            $canonical,
        ]);

        return hash('sha256', $payload);
    }

    /**
     * Canonicalize content for deterministic hashing.
     * Recursively sorts arrays by key and produces a stable JSON string.
     */
    private function canonicalize(array $content): string
    {
        $content = $this->sortRecursive($content);

        return json_encode($content, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private function sortRecursive(array $data): array
    {
        foreach ($data as &$value) {
            if (is_array($value)) {
                $value = $this->sortRecursive($value);
            }
        }
        unset($value);

        if ($this->isAssociative($data)) {
            ksort($data);
        }

        return $data;
    }

    private function isAssociative(array $data): bool
    {
        if ($data === []) {
            return false;
        }

        return array_keys($data) !== range(0, count($data) - 1);
    }
}
