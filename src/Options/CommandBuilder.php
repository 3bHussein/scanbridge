<?php

declare(strict_types=1);

namespace ScanBridge\Options;

use ScanBridge\Spec\OptionSpec;

/**
 * Builds the NAPS2.Console argument vector from canonical options.
 *
 * - Arguments are returned as a list and executed without a shell, so no
 *   shell quoting/escaping is needed or performed.
 * - Valued options always use "--long=value". NAPS2's parser would otherwise
 *   treat a value such as "-v" or "--force" as a separate option.
 * - Options are emitted in spec order so the result is deterministic.
 */
final class CommandBuilder
{
    public function __construct(private readonly OptionSpec $spec)
    {
    }

    /**
     * @param array<string, mixed> $options canonical, already validated
     *
     * @return list<string>
     */
    public function build(array $options): array
    {
        $argv = [];
        foreach ($this->spec->options() as $def) {
            $key = $def['key'];
            if (!array_key_exists($key, $options)) {
                continue;
            }
            $value = $options[$key];
            if ($def['type'] === 'flag') {
                if ($value === true) {
                    $argv[] = $def['long'];
                }
                continue;
            }
            $argv[] = $def['long'] . '=' . (is_bool($value) ? ($value ? 'true' : 'false') : (string) $value);
        }

        return $argv;
    }
}
