import { RouterProvider } from "react-router";
import { router } from "./app/router";
import { LoadingState } from "./shared/components/LoadingState";

export default function App() {
  return (
    <RouterProvider
      router={router}
      fallbackElement={<LoadingState label="Đang khởi tạo ứng dụng..." />}
    />
  );
}
