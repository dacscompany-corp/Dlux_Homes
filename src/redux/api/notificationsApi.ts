import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export interface Notification {
  id: string;
  title: string;
  description: string;
  timestamp: string;
  type: 'info' | 'success' | 'warning';
  // The raw notification_type column (e.g. 'cleaning_assignment',
  // 'cleaning_rejected', 'ReportIssue') — `type` above is the coarse
  // info/success/warning bucket used for color; this is for picking a more
  // specific icon/label when the caller cares which kind of event it was.
  rawType?: string;
  read: boolean;
  user?: {
    first_name?: string;
    last_name?: string;
    email?: string;
  };
}

export const notificationsApi = createApi({
  reducerPath: "notificationsApi",
  baseQuery: fetchBaseQuery({ 
    baseUrl: "/api",
    credentials: 'include', // Include cookies for NextAuth session
  }),
  tagTypes: ['Notification', 'GuestInquiry'],
  endpoints: (builder) => ({
    // Get notifications for current user
    getNotifications: builder.query<Notification[], { unreadOnly?: boolean; limit?: number; offset?: number }>({
      query(params = {}) {
        return {
          url: "/notifications",
          params
        };
      },
      transformResponse: (response: { success: boolean; data: Notification[] }) => {
        return response.data || [];
      },
      providesTags: ['Notification']
    }),

    // Mark notifications as read/unread
    updateNotifications: builder.mutation<
      { success: boolean; message: string },
      { notificationIds: string[]; markAs: 'read' | 'unread' }
    >({
      query(body) {
        return {
          url: "/notifications",
          method: "PATCH",
          body
        };
      },
      invalidatesTags: ['Notification']
    }),

    // Mark all notifications as read
    markAllAsRead: builder.mutation<{ success: boolean; message: string }, Notification[]>({
      queryFn: async (notifications) => {
        try {
          // Extract unread notification IDs from the passed notifications array
          const unreadIds = notifications
            .filter((n: Notification) => !n.read)
            .map((n: Notification) => n.id);

          if (unreadIds.length === 0) {
            return { data: { success: true, message: 'No unread notifications to mark' } };
          }

          const response = await fetch('/api/notifications', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              notificationIds: unreadIds,
              markAs: 'read'
            })
          });

          if (!response.ok) {
            throw new Error('Failed to mark notifications as read');
          }

          const data = await response.json();
          return { data };
        } catch (error) {
          return { error: { status: 500, data: { message: 'Failed to mark all notifications as read' } } };
        }
      },
      invalidatesTags: ['Notification']
    }),

    // Get unread count
    getUnreadCount: builder.query<number, void>({
      query: () => ({
        url: "/notifications",
        params: { unreadOnly: true, limit: 100 }
      }),
      transformResponse: (response: { success: boolean; data: Notification[] }) => {
        return response.data?.length || 0;
      },
      providesTags: ['Notification']
    }),

    getGuestInquiries: builder.query<GuestInquiry[], 'open' | 'resolved' | 'all'>({
      query: (status) => ({ url: "/admin/guest-inquiries", params: { status } }),
      transformResponse: (response: { success: boolean; data: GuestInquiry[] }) => response.data || [],
      providesTags: ['GuestInquiry']
    }),

    updateGuestInquiry: builder.mutation<{ success: boolean; data: GuestInquiry }, { id: string; status: GuestInquiry['status'] }>({
      query: ({ id, status }) => ({ url: `/admin/guest-inquiries/${id}`, method: "PATCH", body: { status } }),
      invalidatesTags: ['GuestInquiry']
    })
  })
});

export interface GuestInquiry {
  id: string;
  source: 'website' | 'messenger';
  kind: 'question' | 'problem';
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  booking_ref: string | null;
  message: string;
  status: 'new' | 'in-progress' | 'resolved';
  handled_by: string | null;
  handled_by_name: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export const {
  useGetNotificationsQuery,
  useUpdateNotificationsMutation,
  useMarkAllAsReadMutation,
  useGetUnreadCountQuery,
  useGetGuestInquiriesQuery,
  useUpdateGuestInquiryMutation
} = notificationsApi;
