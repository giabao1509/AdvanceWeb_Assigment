import React from 'react';

export default class ShellErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[ShellErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="shell-error-box" role="alert">
          <h2>Đã xảy ra lỗi hiển thị</h2>
          <p>Vui lòng tải lại trang hoặc chuyển sang mục khác trên thanh điều hướng.</p>
          <button
            type="button"
            className="shell-btn"
            onClick={() => window.location.reload()}
          >
            Tải lại trang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
