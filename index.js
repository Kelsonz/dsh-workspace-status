/**
 * Host half of the Workspace status bundle.
 *
 * The bundle exists to load its browser half: the sidebar badges are drawn by
 * the Client entry declared in `package.json` (`dsh.client` + the `./client`
 * export). Nothing is registered on the Host, so this plugin has no model
 * experience, reads no session log, and adds no route.
 */

/**
 * Activate the bundle's Host row.
 *
 * Kept empty on purpose: the Host row only carries the bundle into the
 * profile, and registering a Host service or route here would add surface the
 * feature does not need.
 */
export function apply() {}
