// The route table. First match wins; an unmatched path renders NotFoundPage (see App.btsx).
// `auth` is read by the sign-in guard (Task 3). `nav` gives a route a navigation item;
// the shell decides where each item appears (src/components/shell/nav.ts).
import { ADMIN_PATH } from '@/lib/admin/console'
import { EXPLORE_PATH } from '@/lib/discovery'
import { FOLLOWERS_ROUTE, FOLLOWING_ROUTE, REQUESTS_PATH } from '@/lib/graph/follow'
import { CATEGORY_ROUTE } from '@/lib/live/categories'
import {
  CREATOR_ANALYTICS_PATH,
  CREATOR_CONTENT_PATH,
  CREATOR_ONBOARDING_PATH,
  CREATOR_PATH,
  GO_LIVE_PATH
} from '@/lib/live/creatorPaths'
import { LIVE_SESSION_ROUTE } from '@/lib/live/viewer'
import { CREATOR_SUBSCRIPTIONS_PATH, MEMBERSHIP_ROUTE, SUBSCRIPTIONS_PATH } from '@/lib/memberships/paths'
import { MESSAGES_PATH } from '@/lib/messages/paths'
import { HASHTAG_ROUTE, POST_ROUTE } from '@/lib/posts/paths'
import type { RouteDef } from '@/lib/router'
import { SEARCH_PATH } from '@/lib/search/search'
import { ACCOUNT_SETTINGS_PATH } from '@/lib/settings/paths'
import AccountSettingsPage from '@/views/AccountSettingsPage.btsx'
import AdminPage from '@/views/AdminPage.btsx'
import BlockedSettingsPage from '@/views/BlockedSettingsPage.btsx'
import BookmarksPage from '@/views/BookmarksPage.btsx'
import CategoryPage from '@/views/CategoryPage.btsx'
import CreatorAnalyticsPage from '@/views/CreatorAnalyticsPage.btsx'
import CreatorContentPage from '@/views/CreatorContentPage.btsx'
import CreatorOnboardingPage from '@/views/CreatorOnboardingPage.btsx'
import CreatorPage from '@/views/CreatorPage.btsx'
import CreatorSubscriptionsPage from '@/views/CreatorSubscriptionsPage.btsx'
import ExplorePage from '@/views/ExplorePage.btsx'
import FollowRequestsPage from '@/views/FollowRequestsPage.btsx'
import FollowsPage from '@/views/FollowsPage.btsx'
import GoLivePage from '@/views/GoLivePage.btsx'
import HashtagPage from '@/views/HashtagPage.btsx'
import HomePage from '@/views/HomePage.btsx'
import LivePage from '@/views/LivePage.btsx'
import LiveViewerPage from '@/views/LiveViewerPage.btsx'
import LoginPage from '@/views/LoginPage.btsx'
import MembershipPage from '@/views/MembershipPage.btsx'
import MessagesPage from '@/views/MessagesPage.btsx'
import NotificationSettingsPage from '@/views/NotificationSettingsPage.btsx'
import NotificationsPage from '@/views/NotificationsPage.btsx'
import OnboardingPage from '@/views/OnboardingPage.btsx'
import PostPage from '@/views/PostPage.btsx'
import PrivacySettingsPage from '@/views/PrivacySettingsPage.btsx'
import ProfilePage from '@/views/ProfilePage.btsx'
import ProfileSettingsPage from '@/views/ProfileSettingsPage.btsx'
import RegisterPage from '@/views/RegisterPage.btsx'
import SearchPage from '@/views/SearchPage.btsx'
import SettingsPage from '@/views/SettingsPage.btsx'
import SubscriptionsPage from '@/views/SubscriptionsPage.btsx'

export const routes: readonly RouteDef[] = [
  { path: '/', page: HomePage, title: 'Home', auth: 'required', nav: { label: 'Home', icon: 'home' } },
  {
    path: EXPLORE_PATH,
    page: ExplorePage,
    title: 'Explore',
    auth: 'optional',
    nav: { label: 'Explore', icon: 'explore' }
  },
  { path: SEARCH_PATH, page: SearchPage, title: 'Search', auth: 'optional', nav: { label: 'Search', icon: 'search' } },
  { path: '/live', page: LivePage, title: 'Live', auth: 'optional', nav: { label: 'Live', icon: 'broadcast' } },
  { path: LIVE_SESSION_ROUTE, page: LiveViewerPage, title: 'Live', auth: 'optional' },
  { path: CATEGORY_ROUTE, page: CategoryPage, title: 'Category', auth: 'optional' },
  {
    path: MESSAGES_PATH,
    page: MessagesPage,
    title: 'Messages',
    auth: 'required',
    nav: { label: 'Messages', icon: 'message-circle' }
  },
  {
    path: '/notifications',
    page: NotificationsPage,
    title: 'Notifications',
    auth: 'required',
    nav: { label: 'Notifications', icon: 'bell' }
  },
  {
    path: '/bookmarks',
    page: BookmarksPage,
    title: 'History',
    auth: 'required',
    nav: { label: 'History', icon: 'bookmark' }
  },
  { path: ADMIN_PATH, page: AdminPage, title: 'Admin', auth: 'required' },
  {
    path: '/u/:username',
    page: ProfilePage,
    title: 'Profile',
    auth: 'optional',
    nav: { label: 'Profile', icon: 'user' }
  },
  { path: FOLLOWERS_ROUTE, page: FollowsPage, title: 'Followers', auth: 'optional' },
  { path: FOLLOWING_ROUTE, page: FollowsPage, title: 'Following', auth: 'optional' },
  { path: MEMBERSHIP_ROUTE, page: MembershipPage, title: 'Membership', auth: 'optional' },
  { path: POST_ROUTE, page: PostPage, title: 'Post', auth: 'optional' },
  { path: HASHTAG_ROUTE, page: HashtagPage, title: 'Hashtag', auth: 'optional' },
  { path: REQUESTS_PATH, page: FollowRequestsPage, title: 'Follow requests', auth: 'required' },
  { path: CREATOR_PATH, page: CreatorPage, title: 'Creator dashboard', auth: 'required' },
  { path: CREATOR_ANALYTICS_PATH, page: CreatorAnalyticsPage, title: 'Analytics', auth: 'required' },
  { path: CREATOR_CONTENT_PATH, page: CreatorContentPage, title: 'Content', auth: 'required' },
  { path: CREATOR_ONBOARDING_PATH, page: CreatorOnboardingPage, title: 'Creator onboarding', auth: 'required' },
  { path: CREATOR_SUBSCRIPTIONS_PATH, page: CreatorSubscriptionsPage, title: 'Subscriptions', auth: 'required' },
  {
    path: GO_LIVE_PATH,
    page: GoLivePage,
    title: 'Live Stream',
    auth: 'required',
    nav: { label: 'Live Stream', icon: 'video-filled' }
  },
  { path: '/settings', page: SettingsPage, title: 'Settings', auth: 'required' },
  { path: ACCOUNT_SETTINGS_PATH, page: AccountSettingsPage, title: 'Account settings', auth: 'required' },
  { path: SUBSCRIPTIONS_PATH, page: SubscriptionsPage, title: 'Your subscriptions', auth: 'required' },
  { path: '/settings/profile', page: ProfileSettingsPage, title: 'Edit profile', auth: 'required' },
  { path: '/settings/privacy', page: PrivacySettingsPage, title: 'Privacy', auth: 'required' },
  { path: '/settings/blocked', page: BlockedSettingsPage, title: 'Blocked and muted', auth: 'required' },
  { path: '/settings/notifications', page: NotificationSettingsPage, title: 'Notification settings', auth: 'required' },
  { path: '/onboarding', page: OnboardingPage, title: 'Choose a username', auth: 'required' },
  { path: '/login', page: LoginPage, title: 'Sign in', auth: 'optional' },
  { path: '/register', page: RegisterPage, title: 'Create account', auth: 'optional' }
]
