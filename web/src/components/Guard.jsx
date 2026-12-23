import { Component } from 'react'

// A change made through the API can set any part of a creature to anything. If the
// stat block can't be drawn, message says so and the rest of the page still works.
export default class Guard extends Component {
  state = {}
  static getDerivedStateFromError = () => ({ broken: true })
  componentDidUpdate(was) {
    if (this.state.broken && was.block !== this.props.block) this.setState({ broken: false })
  }
  render() {
    return this.state.broken ? <p role="alert">{this.props.message}</p> : this.props.children
  }
}
