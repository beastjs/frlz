// The route table. First match wins; an unmatched path renders NotFoundPage (see App.btsx).
// `auth` is read by the sign-in guard (Task 3). `nav` gives a route a navigation item;
// the shell decides where each item appears (src/components/shell/nav.ts).
import { componentLoader } from '@/lib/componentLoader'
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
import { LIVE_PATH, REELS_PATH } from '@/lib/reels/paths'
import type { RouteDef } from '@/lib/router'
import { SEARCH_PATH } from '@/lib/search/search'
import { ACCOUNT_SETTINGS_PATH } from '@/lib/settings/paths'

const AccountSettingsPage = componentLoader(() => import('@/views/AccountSettingsPage.btsx'))
const AdminPage = componentLoader(() => import('@/views/AdminPage.btsx'))
const BlockedSettingsPage = componentLoader(() => import('@/views/BlockedSettingsPage.btsx'))
const BookmarksPage = componentLoader(() => import('@/views/BookmarksPage.btsx'))
const CategoryPage = componentLoader(() => import('@/views/CategoryPage.btsx'))
const CreatorAnalyticsPage = componentLoader(() => import('@/views/CreatorAnalyticsPage.btsx'))
const CreatorContentPage = componentLoader(() => import('@/views/CreatorContentPage.btsx'))
const CreatorOnboardingPage = componentLoader(() => import('@/views/CreatorOnboardingPage.btsx'))
const CreatorPage = componentLoader(() => import('@/views/CreatorPage.btsx'))
const CreatorSubscriptionsPage = componentLoader(() => import('@/views/CreatorSubscriptionsPage.btsx'))
const ExplorePage = componentLoader(() => import('@/views/ExplorePage.btsx'))
const FollowRequestsPage = componentLoader(() => import('@/views/FollowRequestsPage.btsx'))
const FollowsPage = componentLoader(() => import('@/views/FollowsPage.btsx'))
const GoLivePage = componentLoader(() => import('@/views/GoLivePage.btsx'))
const HashtagPage = componentLoader(() => import('@/views/HashtagPage.btsx'))
const HomePage = componentLoader(() => import('@/views/HomePage.btsx'))
const LivePage = componentLoader(() => import('@/views/LivePage.btsx'))
const LiveViewerPage = componentLoader(() => import('@/views/LiveViewerPage.btsx'))
const LoginPage = componentLoader(() => import('@/views/LoginPage.btsx'))
const MembershipPage = componentLoader(() => import('@/views/MembershipPage.btsx'))
const MessagesPage = componentLoader(() => import('@/views/MessagesPage.btsx'))
const NotificationSettingsPage = componentLoader(() => import('@/views/NotificationSettingsPage.btsx'))
const NotificationsPage = componentLoader(() => import('@/views/NotificationsPage.btsx'))
const OnboardingPage = componentLoader(() => import('@/views/OnboardingPage.btsx'))
const PostPage = componentLoader(() => import('@/views/PostPage.btsx'))
const PremiumPage = componentLoader(() => import('@/views/PremiumPage.btsx'))
const PrivacySettingsPage = componentLoader(() => import('@/views/PrivacySettingsPage.btsx'))
const ProfilePage = componentLoader(() => import('@/views/ProfilePage.btsx'))
const ProfileSettingsPage = componentLoader(() => import('@/views/ProfileSettingsPage.btsx'))
const ReelsPage = componentLoader(() => import('@/views/ReelsPage.btsx'))
const RegisterPage = componentLoader(() => import('@/views/RegisterPage.btsx'))
const SearchPage = componentLoader(() => import('@/views/SearchPage.btsx'))
const SettingsPage = componentLoader(() => import('@/views/SettingsPage.btsx'))
const SubscriptionsPage = componentLoader(() => import('@/views/SubscriptionsPage.btsx'))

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
  {
    path: REELS_PATH,
    page: ReelsPage,
    title: 'Reels',
    auth: 'optional',
    nav: { label: 'Reels', icon: 'reels', also: [LIVE_PATH] }
  },
  { path: LIVE_PATH, page: LivePage, title: 'Live', auth: 'optional' },
  { path: LIVE_SESSION_ROUTE, page: LiveViewerPage, title: 'Live', auth: 'optional' },
  { path: CATEGORY_ROUTE, page: CategoryPage, title: 'Category', auth: 'optional' },
  {
    path: MESSAGES_PATH,
    page: MessagesPage,
    title: 'Chat',
    auth: 'required',
    nav: { label: 'Chats', icon: 'chat' }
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
  { path: '/premium', page: PremiumPage, title: 'Premium', auth: 'required', nav: { label: 'Premium', icon: 'shimmer' } },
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
