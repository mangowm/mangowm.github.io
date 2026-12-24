---
title: Temperature
description: Options and usage for the Temperature module in mangobar.
---

Shows a system temperature sensor in Celsius, Fahrenheit and/or Kelvin.
With no device option, mangobar automatically prefers a CPU/SoC hwmon or
thermal-zone sensor and falls back to the first readable sysfs sensor.

```jsonc
"modules-right": ["temperature"],

"temperature": {
    "format": "{icon} {temperatureC}°C",
    "format-icons": ["", "", ""],
    "warning-threshold": 75,
    "critical-threshold": 90,
    "format-warning": "{icon} {temperatureC}°C",
    "format-critical": " {temperatureC}°C"
}
```

The `temperature` object is optional; enabling the module is enough to use
automatic device selection and the default format.

## Options

| Option               | Type                   | Default               | Description                                                                                                     |
| -------------------- | ---------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `hwmon-path`         | string or string array | auto                  | Temperature input such as `/sys/class/hwmon/hwmon5/temp1_input`; with an array, the first readable path is used |
| `hwmon-name`         | string                 | —                     | Exact hwmon device name from `/sys/class/hwmon/*/name`                                                          |
| `hwmon-by-name`      | string                 | —                     | Substring to match against `/sys/class/hwmon/*/name`                                                            |
| `hwmon-path-abs`     | string                 | —                     | A device's parent `hwmon` directory, used with `input-filename`                                                 |
| `input-filename`     | string                 | `temp1_input`         | Temperature file used by `hwmon-name`, `hwmon-by-name` and `hwmon-path-abs`                                     |
| `thermal-zone`       | int                    | auto                  | Use `/sys/class/thermal/thermal_zoneN/temp`; `0` selects zone 0                                                 |
| `interval`           | int (s)                | global `sys-interval` | Refresh interval override; `0`/omitted uses the global value                                                    |
| `format`             | string                 | `{temperatureC}°C`    | Display format                                                                                                  |
| `format-warning`     | string                 | `format`              | Format used at or above `warning-threshold`                                                                     |
| `format-critical`    | string                 | `format`              | Format used at or above `critical-threshold`                                                                    |
| `warning-threshold`  | int (°C)               | disabled              | Enter the warning state at this Celsius value                                                                   |
| `critical-threshold` | int (°C)               | disabled              | Enter the critical state at this Celsius value                                                                  |
| `format-icons`       | string array           | —                     | Icons ordered from low to high; selected using the critical threshold or 100°C as the range                     |

An explicit device selector is strict: if it cannot be read, the module stays
hidden instead of displaying a different sensor. Selector precedence follows
Waybar: `hwmon-by-name`, `hwmon-path`, `hwmon-path-abs`, `hwmon-name`, then
`thermal-zone`.

The common `format-alt`, `max-length`, click and scroll options also apply.

## Placeholders

| Placeholder             | Description                   |
| ----------------------- | ----------------------------- |
| `{temperatureC}` / `{}` | Temperature in Celsius        |
| `{temperatureF}`        | Temperature in Fahrenheit     |
| `{temperatureK}`        | Temperature in Kelvin         |
| `{icon}`                | Selected `format-icons` entry |

## Specifying a device

Use an exact sysfs input path:

```jsonc
"temperature": {
    "hwmon-path": "/sys/class/hwmon/hwmon5/temp1_input",
    "format": " {temperatureC}°C"
}
```

Or select by hwmon name (`hwmon-name` is exact, `hwmon-by-name` is a
substring match):

```jsonc
"temperature": {
    "hwmon-name": "k10temp",
    "input-filename": "temp1_input"
}
```

The `input-filename` default is already `temp1_input`, so it may be omitted.
To use a Linux thermal zone:

```jsonc
"temperature": {
    "thermal-zone": 0
}
```

List sensor types and readable temperature inputs with:

```sh
for zone in /sys/class/thermal/thermal_zone*; do
    printf '%s: %s\n' "$zone" "$(cat "$zone/type")"
done

for input in /sys/class/hwmon/hwmon*/temp*_input; do
    printf '%s (%s): %s\n' "$input" \
        "$(cat "$(dirname "$input")/name")" "$(cat "$input")"
done
```

## Styling

```css
#temperature {
  background-color: #89a875;
  color: #1b1a1a;
}
#temperature.warning {
  background-color: #fb4934;
}
#temperature.critical {
  background-color: #fb4934;
}
```

With a configured threshold, exceeding it switches the module to the
`#temperature.warning` or `#temperature.critical` state. The built-in theme
uses Gruvbox Dark Hard red (`#fb4934`) for both alert states; override either
selector to map the alert to another color.
