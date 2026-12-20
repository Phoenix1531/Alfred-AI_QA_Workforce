# FLEX-42: Members can cancel their own eligible class bookings

As a member, I want to cancel a class I booked so that I get my credit back when my plans change.

## Acceptance criteria
1. A member can cancel their own `booked` or `waitlisted` booking from the dashboard.
2. The booking status becomes `cancelled`.
3. If cancelled 12+ hours before the class starts, the credits used are restored to the membership.
4. Cancelling a confirmed booking promotes the longest-waiting waitlisted member.
