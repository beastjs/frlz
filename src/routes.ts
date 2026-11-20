// The route table. First match wins; an unmatched path renders NotFoundPage (see App.btsx).
// `auth` is read by the sign-in guard (Task 3). `nav` gives a route a navigation item;
// the shell decides where each item appears (src/components/shell/nav.ts).
import type { RouteDef } from '@/lib/router'
import BookmarksPage from '@/views/BookmarksPage.btsx'
import ExplorePage from '@/views/ExplorePage.btsx'
import GoLivePage from '@/views/GoLivePage.btsx'
import HomePage from '@/views/HomePage.btsx'
import LivePage from '@/views/LivePage.btsx'
import LoginPage from '@/views/LoginPage.btsx'
import NotificationsPage from '@/views/NotificationsPage.btsx'
import ProfilePage from '@/views/ProfilePage.btsx'
import RegisterPage from '@/views/RegisterPage.btsx'
import SettingsPage from '@/views/SettingsPage.btsx'

export const routes: readonly RouteDef[] = [
  { path: '/', page: HomePage, auth: 'required', nav: { label: 'Home', icon: 'home' } },
  { path: '/explore', page: ExplorePage, auth: 'optional', nav: { label: 'Explore', icon: 'compass' } },
  { path: '/live', page: LivePage, auth: 'optional', nav: { label: 'Live', icon: 'broadcast' } },
  { path: '/notifications', page: NotificationsPage, auth: 'required', nav: { label: 'Notifications', icon: 'bell' } },
  { path: '/bookmarks', page: BookmarksPage, auth: 'required', nav: { label: 'Bookmarks', icon: 'bookmark' } },
  { path: '/u/:username', page: ProfilePage, auth: 'optional', nav: { label: 'Profile', icon: 'user' } },
  { path: '/creator/go-live', page: GoLivePage, auth: 'required', nav: { label: 'Go Live', icon: 'video' } },
  { path: '/settings', page: SettingsPage, auth: 'required' },
  { path: '/login', page: LoginPage, auth: 'optional' },
  { path: '/register', page: RegisterPage, auth: 'optional' },
]
