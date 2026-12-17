// Template mount lại mỗi lần đổi trang → hiệu ứng vào trang (CSS thuần, tắt khi người dùng giảm chuyển động).
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter">{children}</div>;
}
